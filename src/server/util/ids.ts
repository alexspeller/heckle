import { customAlphabet } from "nanoid";

const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
const makeId = customAlphabet(alphabet, 12);

export function newId(): string {
  return makeId();
}
