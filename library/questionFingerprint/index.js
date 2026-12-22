import { createHash } from "node:crypto";

const normalizeText = (value) => {
  if (typeof value !== "string") return "";

  return value.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
};

const generateHash = (value) => {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
};

const normalizeMedia = (image) => {
  if (!image) return null;

  return image.publicID || image.url || null;
};

export const generateLanguageFingerprint = (question, language) => {
  const content = question.content?.[language];

  if (!content || !question.subjectID) {
    return undefined;
  }

  if (
    !Array.isArray(content.options) ||
    content.options.length < 2 ||
    content.options.some((option) => !option?.content)
  ) {
    return undefined;
  }

  const normalizedOptions = content.options
    .map((option) =>
      JSON.stringify({
        text: normalizeText(option.content.text),
        image: normalizeMedia(option.content.image),
      }),
    )
    .sort();

  return generateHash({
    subjectID: question.subjectID.toString(),
    language,
    questionType: question.questionType || "single_choice",
    question: normalizeText(content.question?.text),
    commonImage: normalizeMedia(question.questionImage),
    questionImage: normalizeMedia(content.question?.image),
    options: normalizedOptions,
  });
};

export const generateQuestionFingerprints = (question) => {
  const fingerprints = {};

  for (const language of ["en", "hi"]) {
    if (question.availableLanguages?.includes(language)) {
      const fingerprint = generateLanguageFingerprint(question, language);

      if (fingerprint) {
        fingerprints[language] = fingerprint;
      }
    }
  }

  return fingerprints;
};
