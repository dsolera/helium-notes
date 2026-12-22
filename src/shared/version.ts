/**
 * Helium Notes' version (semantic versioning), from package.json, built into the server and the
 * client alike. Raised by hand with each change: the patch for a small change, the minor for
 * each step of the initial development; 1.0.0 when that is done (docs/decisions.md).
 */
import { version } from "../../package.json";

export const VERSION: string = version;
