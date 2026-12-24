const crypto = require("crypto");

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const ALPHANUMERIC = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
function digits(length) { return Array.from({ length }, () => crypto.randomInt(0, 10)).join(""); }
function letters(length) { return Array.from({ length }, () => LETTERS[crypto.randomInt(0, LETTERS.length)]).join(""); }
function alphanumeric(length) { return Array.from({ length }, () => ALPHANUMERIC[crypto.randomInt(0, ALPHANUMERIC.length)]).join(""); }

function generateId(type) {
  switch (String(type || "").toUpperCase()) {
    case "UID": return `ORB${digits(2)}${alphanumeric(3)}`;
    case "PH": return `PH-${letters(3)}${digits(3)}`;
    case "GH": return `GH-${letters(3)}${digits(3)}`;
    case "GHO": return `GHO-${alphanumeric(5)}`;
    case "PIN": return `PIN-${digits(6)}${letters(2)}`;
    case "TX": return `TX-${alphanumeric(5)}`;
    default: throw new Error(`Unknown public ID type: ${type}`);
  }
}

module.exports = { generateId };
