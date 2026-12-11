const fs = require("fs");
const path = require("path");

const DATA_DIR = path.resolve(
  process.env.QUIZIFY_DATA_DIR || process.env.QUIZAWS_DATA_DIR || path.join(__dirname, "data")
);

class StorageError extends Error {
  constructor(message, cause) {
    super(message, { cause });
    this.name = "StorageError";
    this.code = "STORAGE_ERROR";
  }
}

function dataFile(name) {
  return path.join(DATA_DIR, name);
}

function ensureCollectionFile(file, key) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify({ [key]: [] }, null, 2));
  }
}

function readCollection(file, key) {
  try {
    ensureCollectionFile(file, key);
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(data[key])) {
      throw new Error(`Expected "${key}" to be an array.`);
    }
    return data[key];
  } catch (error) {
    if (error instanceof StorageError) throw error;
    throw new StorageError(`Could not read persistent data file "${file}".`, error);
  }
}

function writeCollection(file, key, records) {
  const temporaryFile = `${file}.${process.pid}.tmp`;
  try {
    ensureCollectionFile(file, key);
    fs.writeFileSync(temporaryFile, JSON.stringify({ [key]: records }, null, 2));
    fs.renameSync(temporaryFile, file);
  } catch (error) {
    try {
      if (fs.existsSync(temporaryFile)) fs.unlinkSync(temporaryFile);
    } catch (cleanupError) {
      console.error("Could not remove temporary storage file:", cleanupError.message);
    }
    throw new StorageError(`Could not write persistent data file "${file}".`, error);
  }
}

module.exports = { StorageError, dataFile, readCollection, writeCollection };
