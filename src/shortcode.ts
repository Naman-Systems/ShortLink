import { customAlphabet } from "nanoid";

import { CODE_ALPHABET, CODE_LENGTH } from "./config.js";

export const generateCode = customAlphabet(CODE_ALPHABET, CODE_LENGTH);
