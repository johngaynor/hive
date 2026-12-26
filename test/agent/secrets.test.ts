// Starts hive: none
import assert from "node:assert/strict";
import { test } from "node:test";
import { readSecret } from "../../src/agent/secrets.ts";
import { HiveError } from "../../src/error.ts";
import { setEnv } from "../fake-claude.ts";
import { tempFolder } from "../factory/imports-shared.ts";
import { ME, holding } from "../fake-keychain.ts";
import type { Item } from "../fake-keychain.ts";

const ITEMS: Item[] = [["hive-secret/TEST_ONE", ME, "from the keychain"], ["hive-secret/TEST_ONE_MORE", ME, "of another"]];

/** Each row is a secret TEST_ONE that is read: where it is, what its variable has, the items of the keychain, or null when there is no `security`, what that does before it does what it is asked, and what is read, or why nothing can be. */
const READ: [what: string, variable: string | undefined, items: Item[] | null, spoil: string, gives: string | null | HiveError][] = [
  ["in the variable and the keychain comes from the variable, without the space around it", " from the variable\n", ITEMS, "", "from the variable"],
  ["in the variable alone comes from there", "from the variable", [], "", "from the variable"],
  ["in the variable comes from there on a computer with no keychain", "from the variable", null, "", "from the variable"],
  ["in the keychain comes from there", undefined, ITEMS, "", "from the keychain"],
  ["in the keychain comes from there when the variable is blank", " ", ITEMS, "", "from the keychain"],
  ["in the keychain under another account alone comes from there", undefined, [["hive-secret/TEST_ONE", "someone", "from the keychain"]], "", "from the keychain"],
  ["in the keychain with a blank value is null", undefined, [["hive-secret/TEST_ONE", ME, " "]], "", null],
  ["in neither is null", undefined, ITEMS.slice(1), "", null],
  ["in neither is null on a computer with no keychain", undefined, null, "", null],
  ["in a keychain that is locked says so", undefined, ITEMS, 'console.error("security: User interaction is not allowed."); process.exit(36);', new HiveError("hive can't read the secret TEST_ONE: security: User interaction is not allowed.")],
];
for (const [what, variable, items, spoil, gives] of READ) {
  test(`a secret ${what}`, async (t) => {
    setEnv(t, "HIVE_SECRET_TEST_ONE", variable);
    const keychain = items === null ? null : holding(t, items, spoil);
    if (keychain === null) setEnv(t, "PATH", tempFolder(t));
    if (gives instanceof HiveError) await assert.rejects(readSecret("TEST_ONE"), gives);
    else assert.equal(await readSecret("TEST_ONE"), gives);
    if (gives === "from the variable" && keychain !== null) assert.deepEqual(keychain.asked(), [], "the keychain isn't asked");
  });
}

/** Each row is a name that hive takes for no secret, and the name of the one that a lookup of it would find. */
const NO_NAMES: [what: string, name: string, found: string][] = [
  ["a NUL character in it, after the name of one that is there", "TEST_ONE\0MORE", "TEST_ONE"],
  ["half of a surrogate pair in it, which a program is given as another character", "TEST_ONE\ud800", "TEST_ONE\ufffd"],
  ["a line break in it", "TEST_ONE\nMORE", "TEST_ONE\nMORE"],
];
for (const [what, name, found] of NO_NAMES) {
  test(`a secret whose name has ${what} is null, and nothing is looked up`, async (t) => {
    const keychain = holding(t, [[`hive-secret/${found}`, ME, "from the keychain"]]);
    assert.equal(await readSecret(name), null, "with its item");
    setEnv(t, `HIVE_SECRET_${found}`, "from the variable");
    assert.equal(await readSecret(name), null, "with its variable");
    assert.deepEqual(keychain.asked(), [], "the keychain isn't asked");
  });
}
