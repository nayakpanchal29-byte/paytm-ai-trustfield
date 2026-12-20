const fs = require("node:fs");
const path = require("node:path");

function loadEnvironmentFile(directory = process.cwd()) {
  const filePath = path.join(directory, ".env");
  let contents;
  try {
    contents = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw new Error(`Could not read the local environment file: ${error.message}`);
  }

  for (const [index, rawLine] of contents.split(/\r?\n/).entries()) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!match) throw new Error(`Invalid .env syntax on line ${index + 1}.`);

    let value = match[2];
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0];
      if (value.length < 2 || value[value.length - 1] !== quote) {
        throw new Error(`Unclosed quoted value in .env on line ${index + 1}.`);
      }
      value = value.slice(1, -1);
    } else {
      const commentIndex = value.indexOf(" #");
      if (commentIndex >= 0) value = value.slice(0, commentIndex).trimEnd();
    }

    if (process.env[match[1]] === undefined) process.env[match[1]] = value;
  }

  return true;
}

module.exports = { loadEnvironmentFile };
