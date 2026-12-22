import AttemptV2 from "../../models/v2/Attempt.js";

export class TimingGroupTransitionError extends Error {
  constructor(message, statusCode = 409) {
    super(message);
    this.name = "TimingGroupTransitionError";
    this.statusCode = statusCode;
  }
}

const getFirstQuestionInGroup = (attempt, group) => {
  const allowedSectionIDs = new Set(group.sectionIDs.map(String));
  const section = [...attempt.testSnapshot.sections]
    .filter((item) => allowedSectionIDs.has(String(item.sectionID)))
    .sort((left, right) => left.order - right.order)[0];
  const question = section?.questions
    ?.slice()
    .sort((left, right) => left.order - right.order)[0];

  if (!section || !question) {
    throw new TimingGroupTransitionError(
      "Timing group has no accessible questions",
    );
  }

  return {
    currentSectionID: section.sectionID,
    currentQuestionID: question.questionID,
  };
};

const getVersionFilter = (attempt) =>
  attempt.__v === undefined
    ? { __v: { $exists: false } }
    : { __v: attempt.__v };

const reloadOwnedAttempt = async (attemptID, userId) => {
  const attempt = await AttemptV2.findOne({
    _id: attemptID,
    userId,
  }).select("+testSnapshot");

  if (!attempt) {
    throw new TimingGroupTransitionError("Attempt not found", 404);
  }

  return attempt;
};

export const reconcileExpiredTimingGroups = async (
  initialAttempt,
  userId,
  serverTime = new Date(),
) => {
  if (initialAttempt.timingState.mode !== "grouped") {
    return { attempt: initialAttempt, requiresSubmission: false };
  }

  let attempt = initialAttempt;

  for (let retry = 0; retry < 5; retry += 1) {
    if (attempt.status !== "in_progress") {
      return {
        attempt,
        requiresSubmission:
          attempt.status === "submitted" &&
          attempt.timingState.groups.every(
            (group) => group.status === "completed",
          ),
      };
    }

    const groups = attempt.timingState.groups.map((group) =>
      group.toObject ? group.toObject() : { ...group },
    );
    const currentGroupKey = attempt.timingState.currentGroupKey;
    const currentGroup = groups.find((group) => group.key === currentGroupKey);

    if (!currentGroup) {
      throw new TimingGroupTransitionError("No current timing group found");
    }

    const orderedGroups = [...groups].sort(
      (left, right) => left.order - right.order,
    );
    const activeGroups = groups.filter((group) => group.status === "active");

    if (
      currentGroup.status === "completed" &&
      groups.every((group) => group.status === "completed")
    ) {
      return { attempt, requiresSubmission: true };
    }

    if (
      currentGroup.status !== "active" ||
      activeGroups.length !== 1 ||
      activeGroups[0].key !== currentGroupKey
    ) {
      throw new TimingGroupTransitionError("Invalid active timing group state");
    }

    const originalDeadlineAt = currentGroup.deadlineAt;

    if (
      !(originalDeadlineAt instanceof Date) ||
      Number.isNaN(originalDeadlineAt.getTime())
    ) {
      throw new TimingGroupTransitionError("Invalid timing group deadline");
    }

    if (serverTime < originalDeadlineAt) {
      return { attempt, requiresSubmission: false };
    }

    let activeGroup = currentGroup;
    let nextSectionID = attempt.currentSectionID;
    let nextQuestionID = attempt.currentQuestionID;
    let resultingGroupKey = currentGroupKey;
    let requiresSubmission = false;

    while (serverTime >= activeGroup.deadlineAt) {
      const deadlineAt = new Date(activeGroup.deadlineAt);
      activeGroup.status = "completed";
      activeGroup.completedAt = deadlineAt;

      const nextGroup = orderedGroups.find(
        (group) =>
          group.order > activeGroup.order && group.status === "locked",
      );

      if (!nextGroup) {
        requiresSubmission = true;
        break;
      }

      nextGroup.status = "active";
      nextGroup.startedAt = deadlineAt;
      nextGroup.deadlineAt = new Date(
        deadlineAt.getTime() + nextGroup.durationSeconds * 1000,
      );
      resultingGroupKey = nextGroup.key;

      const firstQuestion = getFirstQuestionInGroup(attempt, nextGroup);
      nextSectionID = firstQuestion.currentSectionID;
      nextQuestionID = firstQuestion.currentQuestionID;
      activeGroup = nextGroup;
    }

    const updatedAttempt = await AttemptV2.findOneAndUpdate(
      {
        _id: attempt._id,
        userId,
        status: "in_progress",
        "timingState.mode": "grouped",
        "timingState.currentGroupKey": currentGroupKey,
        ...getVersionFilter(attempt),
        "timingState.groups": {
          $elemMatch: {
            key: currentGroupKey,
            status: "active",
            deadlineAt: originalDeadlineAt,
          },
        },
      },
      {
        $set: {
          "timingState.groups": groups,
          "timingState.currentGroupKey": resultingGroupKey,
          currentSectionID: nextSectionID,
          currentQuestionID: nextQuestionID,
          lastActivityAt: serverTime,
        },
        $inc: { __v: 1 },
      },
      { new: true, runValidators: true },
    ).select("+testSnapshot");

    if (updatedAttempt) {
      return { attempt: updatedAttempt, requiresSubmission };
    }

    attempt = await reloadOwnedAttempt(attempt._id, userId);
  }

  throw new TimingGroupTransitionError(
    "Attempt timing state changed; retry the request",
  );
};
