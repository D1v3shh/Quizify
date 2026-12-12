const assert = require("node:assert/strict");
const { test } = require("node:test");
const { csvToQuiz } = require("../server/csv");
const { previewQuizCsv } = require("../client/src/csvPreview.js");

const HEADER = "question,answer1,answer2,answer3,answer4,correct,timeLimit";

test("CSV preview matches server parsing for quoted commas, escaped quotes, and special characters", () => {
  const csv = `${HEADER}\r\n"Which city is called ""The Big Apple"", in the US?","New York, NY",Boston,Miami,,1,30\r\n`;
  const preview = previewQuizCsv(csv, "Cities, & culture");
  const imported = csvToQuiz(csv, "Cities, & culture");

  assert.deepEqual(preview.errors, []);
  assert.deepEqual(preview.quiz, imported.quiz);
  assert.equal(preview.quiz.questions[0].text, 'Which city is called "The Big Apple", in the US?');
  assert.equal(preview.quiz.questions[0].answers[0], "New York, NY");
});

test("CSV preview accepts the existing headerless row format", () => {
  const preview = previewQuizCsv("What is 2 + 2?,4,5,,,1,20", "Quick quiz");

  assert.deepEqual(preview.errors, []);
  assert.equal(preview.quiz.questions.length, 1);
  assert.equal(preview.quiz.questions[0].correctIndex, 0);
});

test("empty CSV and a header with missing columns are rejected", () => {
  assert.match(previewQuizCsv(" \r\n").errors[0], /empty/i);
  const missingColumns = previewQuizCsv("question,answer1,correct\nQ,A,1");
  assert.equal(missingColumns.quiz, null);
  assert.ok(missingColumns.errors.some((error) => /answer2/.test(error)));
});

test("client and server reject malformed headers and malformed quoting consistently", () => {
  const invalidHeader = "question,answer1,answer2,answer3,wrong,correct,timeLimit\nQ,A,B,C,D,1,20";
  const preview = previewQuizCsv(invalidHeader);
  const imported = csvToQuiz(invalidHeader);
  assert.equal(preview.quiz, null);
  assert.equal(imported.quiz, null);
  assert.match(preview.errors[0], /Column 5 must be answer4/);
  assert.equal(imported.warnings[0], preview.errors[0]);

  const malformed = '"Unclosed question,Yes,No,,,1,20';
  assert.match(previewQuizCsv(malformed).errors[0], /missing its closing quote/i);
  assert.match(csvToQuiz(malformed).warnings[0], /missing its closing quote/i);
});

test("rows with missing answers are reported and cannot create an empty quiz", () => {
  const preview = previewQuizCsv(`${HEADER}\nOnly one answer,Yes,,,,1,20\n`);

  assert.equal(preview.quiz, null);
  assert.ok(preview.errors.some((error) => /No valid questions/.test(error)));
  assert.ok(preview.warnings.some((warning) => /at least 2 answers/.test(warning)));
});

test("valid questions remain previewable while invalid rows are shown as warnings", () => {
  const preview = previewQuizCsv(
    `${HEADER}\nValid question,Yes,No,,,1,20\nInvalid row,Only one,,,,1,20\n`
  );

  assert.deepEqual(preview.errors, []);
  assert.equal(preview.quiz.questions.length, 1);
  assert.ok(preview.warnings.some((warning) => /at least 2 answers/.test(warning)));
});

test("malformed quoted fields are rejected before import", () => {
  const preview = previewQuizCsv(`${HEADER}\n"Question without a closing quote,Yes,No,,,1,20`);

  assert.equal(preview.quiz, null);
  assert.match(preview.errors[0], /missing its closing quote/i);
});
