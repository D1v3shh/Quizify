function parseRecords(source) {
  const text = String(source).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let afterQuote = false;

  function pushField() {
    row.push(field);
    field = "";
    afterQuote = false;
  }

  function pushRow() {
    pushField();
    rows.push(row);
    row = [];
  }

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (inQuotes) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          inQuotes = false;
          afterQuote = true;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (afterQuote) {
      if (character === ",") pushField();
      else if (character === "\n") pushRow();
      else if (character !== " " && character !== "\t") {
        return { rows: [], error: "A quoted field has extra characters after its closing quote." };
      }
      continue;
    }

    if (character === '"') {
      if (field.trim()) {
        return { rows: [], error: "A quote must start at the beginning of a CSV field." };
      }
      field = "";
      inQuotes = true;
    } else if (character === ",") {
      pushField();
    } else if (character === "\n") {
      pushRow();
    } else {
      field += character;
    }
  }

  if (inQuotes) return { rows: [], error: "A quoted field is missing its closing quote." };
  if (field.length > 0 || row.length > 0 || afterQuote) {
    pushField();
    rows.push(row);
  }
  return { rows, error: "" };
}

function normalizeHeader(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s_-]/g, "");
}

function parseCorrectAnswer(value, answerCount) {
  const correct = String(value || "").trim();
  let index = -1;
  if (/^[0-9]+$/.test(correct)) index = Number.parseInt(correct, 10) - 1;
  else if (/^[a-d]$/i.test(correct)) index = correct.toUpperCase().charCodeAt(0) - 65;
  return index >= 0 && index < answerCount ? index : -1;
}

export function previewQuizCsv(source, fallbackTitle = "Imported Quiz") {
  const parsed = parseRecords(source);
  if (parsed.error) return { quiz: null, errors: [parsed.error], warnings: [] };

  const rows = parsed.rows.filter((row) => row.some((cell) => cell.trim() !== ""));
  if (rows.length === 0) {
    return { quiz: null, errors: ["The CSV file is empty."], warnings: [] };
  }

  const knownHeaders = [
    "question",
    "questions",
    "q",
    "answer1",
    "answer2",
    "answer3",
    "answer4",
    "correct",
    "timelimit",
  ];
  const hasHeader = rows[0].map(normalizeHeader).some((header) => knownHeaders.includes(header));
  let firstDataRow = 0;
  const errors = [];
  const warnings = [];

  if (hasHeader) {
    const header = rows[0].map(normalizeHeader);
    const requiredHeaders = [
      ["question", "questions", "q"],
      ["answer1"],
      ["answer2"],
      ["answer3"],
      ["answer4"],
      ["correct"],
    ];
    for (const [index, acceptedNames] of requiredHeaders.entries()) {
      if (!acceptedNames.includes(header[index])) {
        errors.push(`Column ${index + 1} must be ${acceptedNames[0]}.`);
      }
    }
    if (header[6] && header[6] !== "timelimit") {
      errors.push("Column 7 must be timeLimit, or omit it.");
    }
    if (header.length > 7) {
      errors.push("The CSV header must not contain columns after timeLimit.");
    }
    if (errors.length > 0) return { quiz: null, errors, warnings, hasHeader };
    firstDataRow = 1;
  }

  const questions = [];
  for (let rowIndex = firstDataRow; rowIndex < rows.length; rowIndex += 1) {
    const columns = rows[rowIndex].map((cell) => cell.trim());
    const rowNumber = rowIndex + 1;
    const questionText = columns[0];
    if (!questionText) {
      warnings.push(`Row ${rowNumber}: no question text — skipped.`);
      continue;
    }

    const answers = [columns[1], columns[2], columns[3], columns[4]]
      .filter((answer) => answer !== undefined && answer !== "")
      .slice(0, 4);
    if (answers.length < 2) {
      warnings.push(`Row ${rowNumber}: needs at least 2 answers — skipped.`);
      continue;
    }

    const correctIndex = parseCorrectAnswer(columns[5], answers.length);
    if (correctIndex < 0) {
      warnings.push(`Row ${rowNumber}: correct must be an answer number or letter — skipped.`);
      continue;
    }

    let timeLimit = Number.parseInt((columns[6] || "").trim(), 10);
    if (!Number.isFinite(timeLimit) || timeLimit < 5 || timeLimit > 120) {
      if (columns[6]) warnings.push(`Row ${rowNumber}: invalid timeLimit will use 20 seconds.`);
      timeLimit = 20;
    }

    if (questionText.length > 300) {
      warnings.push(`Row ${rowNumber}: question text will be shortened to 300 characters.`);
    }
    if (answers.some((answer) => answer.length > 120)) {
      warnings.push(`Row ${rowNumber}: answer text will be shortened to 120 characters.`);
    }

    questions.push({
      text: questionText.slice(0, 300),
      answers: answers.map((answer) => answer.slice(0, 120)),
      correctIndex,
      timeLimit,
    });
  }

  if (questions.length === 0) {
    return {
      quiz: null,
      errors: ["No valid questions were found. Check the question text, answers, and correct-answer column."],
      warnings,
      hasHeader,
    };
  }

  return {
    quiz: {
      title: String(fallbackTitle || "Imported Quiz").slice(0, 120),
      questions,
    },
    errors: [],
    warnings,
    hasHeader,
  };
}
