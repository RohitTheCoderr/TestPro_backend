import AttemptV2 from "../../models/v2/Attempt.js";
import { calculateAttemptResultV2 } from "./calculateAttemptResultV2.js";
import { reconcileExpiredTimingGroups } from "./timingGroupTransition.js";

export class AttemptFinalizationError extends Error {
  constructor(message, statusCode = 409) {
    super(message);
    this.name = "AttemptFinalizationError";
    this.statusCode = statusCode;
  }
}

const getVersionFilter = (attempt) =>
  attempt.__v === undefined
    ? { __v: { $exists: false } }
    : { __v: attempt.__v };

const loadAttempt = async (attemptID, userId) => {
  const filter = { _id: attemptID };
  if (userId) {
    filter.userId = userId;
  }

  const attempt = await AttemptV2.findOne(filter).select("+testSnapshot");
  if (!attempt) {
    throw new AttemptFinalizationError("Attempt not found", 404);
  }

  return attempt;
};

const requireDate = (value, fieldName) => {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new AttemptFinalizationError(`Invalid ${fieldName}`);
  }

  return value;
};

const getEffectiveCompletion = (attempt, submittedAt) => {
  const { mode, deadlineAt } = attempt.timingState;

  if (mode === "untimed") {
    return {
      submissionReason: "manual",
      effectiveCompletionAt: submittedAt,
    };
  }

  if (mode === "overall") {
    const overallDeadline = requireDate(deadlineAt, "overall deadline");
    const timedOut = submittedAt >= overallDeadline;

    return {
      submissionReason: timedOut ? "timeout" : "manual",
      effectiveCompletionAt: timedOut ? overallDeadline : submittedAt,
    };
  }

  throw new AttemptFinalizationError("Invalid attempt timing mode");
};

const getGroupedCompletion = (attempt, submittedAt) => {
  const groups = attempt.timingState.groups || [];
  const orderedGroups = [...groups].sort(
    (left, right) => left.order - right.order,
  );
  const finalGroup = orderedGroups[orderedGroups.length - 1];

  if (!finalGroup) {
    throw new AttemptFinalizationError("Attempt has no timing groups");
  }

  const finalDeadline = requireDate(
    finalGroup.deadlineAt,
    "final timing group deadline",
  );
  const allGroupsCompleted = groups.every(
    (group) => group.status === "completed",
  );

  if (allGroupsCompleted) {
    return {
      submissionReason: "timeout",
      effectiveCompletionAt: finalDeadline,
    };
  }

  const currentGroup = groups.find(
    (group) =>
      group.key === attempt.timingState.currentGroupKey &&
      group.status === "active",
  );

  if (!currentGroup || currentGroup.key !== finalGroup.key) {
    throw new AttemptFinalizationError(
      "All timing groups must finish before submission",
    );
  }

  if (
    groups.some(
      (group) =>
        group.key !== currentGroup.key && group.status !== "completed",
    )
  ) {
    throw new AttemptFinalizationError(
      "All timing groups must finish before submission",
    );
  }

  const currentDeadline = requireDate(
    currentGroup.deadlineAt,
    "current timing group deadline",
  );
  const allowEarlyFinalGroup =
    attempt.testSnapshot.timing?.allowEarlyGroupSubmit === true;

  if (submittedAt < currentDeadline && !allowEarlyFinalGroup) {
    throw new AttemptFinalizationError(
      "The final timing group has not expired",
    );
  }

  if (submittedAt >= currentDeadline) {
    return {
      submissionReason: "timeout",
      effectiveCompletionAt: currentDeadline,
    };
  }

  return {
    submissionReason: "manual",
    effectiveCompletionAt: submittedAt,
  };
};

const getCompletedTimingGroups = (attempt, submittedAt) => {
  if (attempt.timingState.mode !== "grouped") {
    return undefined;
  }

  return attempt.timingState.groups.map((group) => {
    const completedGroup = group.toObject ? group.toObject() : { ...group };

    if (completedGroup.status === "active") {
      completedGroup.status = "completed";
      completedGroup.completedAt = submittedAt;
    }

    return completedGroup;
  });
};

const ensureSubmittedResult = (attempt) => {
  if (!attempt.result) {
    throw new AttemptFinalizationError(
      "Submitted attempt is missing its saved result",
    );
  }

  return {
    attempt,
    alreadySubmitted: true,
    effectiveCompletionAt: null,
  };
};

export const finalizeAttemptV2 = async (
  attemptID,
  userId,
  initialAttempt = null,
  { automatic = false } = {},
) => {
  let attempt = initialAttempt || (await loadAttempt(attemptID, userId));

  for (let retry = 0; retry < 10; retry += 1) {
    if (attempt.status === "submitted") {
      return ensureSubmittedResult(attempt);
    }

    if (attempt.status === "abandoned") {
      throw new AttemptFinalizationError(
        "Abandoned attempts cannot be submitted",
      );
    }

    if (attempt.status !== "in_progress") {
      throw new AttemptFinalizationError("Attempt is not eligible for submission");
    }

    const submittedAt = new Date();
    let completion;

    if (attempt.timingState.mode === "grouped") {
      const reconciliation = await reconcileExpiredTimingGroups(
        attempt,
        userId || attempt.userId,
        submittedAt,
      );
      attempt = reconciliation.attempt;

      if (attempt.status === "submitted") {
        return ensureSubmittedResult(attempt);
      }

      completion = getGroupedCompletion(attempt, submittedAt);
    } else {
      completion = getEffectiveCompletion(attempt, submittedAt);
    }

    if (automatic && attempt.testSnapshot.rules?.autoSubmitOnTimeout !== true) {
      throw new AttemptFinalizationError(
        "Automatic submission is disabled for this attempt",
        403,
      );
    }

    if (automatic && completion.submissionReason !== "timeout") {
      throw new AttemptFinalizationError(
        "Attempt deadline has not expired",
      );
    }

    const result = calculateAttemptResultV2(
      attempt,
      completion.effectiveCompletionAt,
    );
    const timingGroups = getCompletedTimingGroups(attempt, submittedAt);
    const setFields = {
      status: "submitted",
      submittedAt,
      submissionReason: completion.submissionReason,
      result,
      lastActivityAt: submittedAt,
    };

    if (timingGroups) {
      setFields["timingState.groups"] = timingGroups;
    }

    const filter = {
      _id: attempt._id,
      userId: attempt.userId,
      status: "in_progress",
      ...getVersionFilter(attempt),
    };
    const updatedAttempt = await AttemptV2.findOneAndUpdate(
      filter,
      {
        $set: setFields,
        $inc: { __v: 1 },
      },
      { new: true, runValidators: true },
    );

    if (updatedAttempt) {
      return {
        attempt: updatedAttempt,
        alreadySubmitted: false,
        effectiveCompletionAt: completion.effectiveCompletionAt,
      };
    }

    attempt = await loadAttempt(attemptID, userId);
  }

  throw new AttemptFinalizationError(
    "Attempt changed during submission; retry the request",
  );
};
