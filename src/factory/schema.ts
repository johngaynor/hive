// Reads YAML and checks it against the schemas of the Open Factory Spec, for
// each kind of file that a factory has.

import { readFileSync } from "node:fs";
import { Ajv2020 } from "ajv/dist/2020.js";
import { parse } from "yaml";

/** The version of OFS that hive reads, whose schemas are in schemas/ofs-<version>/. */
export const SCHEMA_VERSION = "0.2.0";

const SCHEMAS = [
  "common.schema.json",
  "factory.schema.json",
  "worker.schema.json",
  "import.schema.json",
  "automation.schema.json",
  "scorer.schema.json",
  "runner.schema.json",
  "webhook.schema.json",
  "settings.schema.json",
  "benchmark-suite.schema.json",
  "benchmark-task.schema.json",
  "component-exports.schema.json",
];

const ajv = new Ajv2020({ allErrors: true, strict: false });
for (const name of SCHEMAS) {
  ajv.addSchema(JSON.parse(readFileSync(new URL(`../../schemas/ofs-${SCHEMA_VERSION}/${name}`, import.meta.url), "utf8")), name);
}

/** `value` as a mapping, or null when it is anything else, since a file that failed its schema may hold anything. */
export function mapping(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** Parses YAML, and checks it against no schema. `data` is undefined when it isn't YAML, and an empty mapping when it is empty. */
export function parseYaml(text: string, file: string): { data: unknown; problems: string[] } {
  try {
    return { data: parse(text) ?? {}, problems: [] };
  } catch (error) {
    return { data: undefined, problems: [`${file}: ${(error as Error).message.split("\n")[0]}`] };
  }
}

/** Parses YAML and checks it against one of OFS's schemas. */
export function readYaml(text: string, file: string, schema: string): { data: unknown; problems: string[] } {
  const { data, problems: ofYaml } = parseYaml(text, file);
  if (ofYaml.length > 0) return { data, problems: ofYaml };
  const check = ajv.getSchema(schema)!;
  if (check(data)) return { data, problems: [] };
  // The error of an `if` only says that its `then` or `else` failed, and what failed in there has an error of its own.
  const problems = check.errors!.filter(({ keyword }) => keyword !== "if").map(({ instancePath, message, params }) => {
    const at = instancePath.split("/").slice(1).join(".");
    const key = params.additionalProperty === undefined ? "" : `: ${params.additionalProperty}`;
    return `${file}${at === "" ? "" : ` ${at}`}: ${message}${key}`;
  });
  return { data, problems: [...new Set(problems)] };
}
