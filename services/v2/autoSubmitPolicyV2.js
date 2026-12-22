export class AutoSubmitPolicyError extends Error {
  constructor(message) {
    super(message);
    this.name = "AutoSubmitPolicyError";
    this.statusCode = 400;
  }
}

export const validateSubmissionSettingsV2 = (settings) => {
  if (
    !settings ||
    typeof settings !== "object" ||
    Array.isArray(settings)
  ) {
    throw new AutoSubmitPolicyError("submissionSettings must be an object");
  }

  const unsupportedFields = Object.keys(settings).filter(
    (field) => field !== "autoSubmitOnTimeout",
  );
  if (unsupportedFields.length) {
    throw new AutoSubmitPolicyError(
      `Unsupported submission setting: ${unsupportedFields.join(", ")}`,
    );
  }

  const value = settings.autoSubmitOnTimeout;
  if (value !== undefined && value !== null && typeof value !== "boolean") {
    throw new AutoSubmitPolicyError(
      "submissionSettings.autoSubmitOnTimeout must be a boolean or null",
    );
  }

  return settings;
};

export const resolveAutoSubmitPolicyV2 = ({ test, timing, pattern }) => {
  if (!test || typeof test !== "object") {
    throw new AutoSubmitPolicyError("Test configuration is required");
  }

  let settings = test.submissionSettings;
  if (settings?.toObject) {
    settings = settings.toObject();
  }
  if (settings !== undefined && settings !== null) {
    validateSubmissionSettingsV2(settings);
  }

  const override = settings?.autoSubmitOnTimeout;
  const timingMode = timing?.mode;

  if (timingMode === "untimed") {
    if (override === true) {
      throw new AutoSubmitPolicyError(
        "Auto-submission cannot be enabled for an untimed test",
      );
    }

    return false;
  }

  if (!["overall", "grouped"].includes(timingMode)) {
    throw new AutoSubmitPolicyError("Invalid test timing mode");
  }

  if (typeof override === "boolean") {
    return override;
  }

  if (test.testType === "practice") {
    return false;
  }

  if (!["mock", "pyq", "sectional"].includes(test.testType)) {
    throw new AutoSubmitPolicyError("Invalid test type");
  }

  const inheritedPolicy = pattern?.rules?.autoSubmitOnTimeout;
  if (typeof inheritedPolicy === "boolean") {
    return inheritedPolicy;
  }

  if (inheritedPolicy === undefined) {
    return true;
  }

  throw new AutoSubmitPolicyError(
    "Exam pattern auto-submission policy must be a boolean",
  );
};
