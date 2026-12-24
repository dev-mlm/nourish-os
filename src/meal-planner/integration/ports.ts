import * as policy from "../policy/index.js";
import * as generation from "../generation/index.js";
import * as validation from "../validation/index.js";
import * as memory from "../memory/index.js";
import * as review from "../review/index.js";
import * as grocery from "../grocery/index.js";
import type { Ports } from "../contracts/index.js";
export const ports: Ports = {
  ...policy,
  ...generation,
  ...validation,
  ...memory,
  ...review,
  ...grocery,
};
