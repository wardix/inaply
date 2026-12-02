#!/usr/bin/env python3
"""OpenAPI 3.0.x structural and $ref validator for Inaply contracts."""

import sys
from typing import Any, List
import yaml

VALID_HTTP_METHODS = {"get", "post", "put", "patch", "delete", "options", "head", "trace"}
VALID_SCHEMA_TYPES = {"object", "array", "string", "number", "integer", "boolean"}


def _resolve_json_pointer(doc: Any, ref: str) -> bool:
    if not isinstance(ref, str) or not ref.startswith("#/"):
        return False
    parts = ref[2:].split("/")
    current = doc
    for raw_part in parts:
        part = raw_part.replace("~1", "/").replace("~0", "~")
        if isinstance(current, dict) and part in current:
            current = current[part]
        else:
            return False
    return True


def _walk_refs_and_schemas(node: Any, root: Any, loc: str, errors: List[str]) -> None:
    if isinstance(node, dict):
        if "$ref" in node:
            ref = node["$ref"]
            if not _resolve_json_pointer(root, ref):
                errors.append(f"{loc}: unresolved $ref '{ref}'")
        if "type" in node and isinstance(node["type"], str):
            # Only validate schema 'type' (ignore securityScheme 'type' like http/apiKey/oauth2/openIdConnect)
            if not loc.startswith("components.securitySchemes"):
                if node["type"] not in VALID_SCHEMA_TYPES:
                    errors.append(f"{loc}: invalid schema type '{node['type']}'")
                if node["type"] == "array" and "items" not in node:
                    errors.append(f"{loc}: array schema missing 'items'")
        for k, v in node.items():
            _walk_refs_and_schemas(v, root, f"{loc}.{k}" if loc else str(k), errors)
    elif isinstance(node, list):
        for idx, item in enumerate(node):
            _walk_refs_and_schemas(item, root, f"{loc}[{idx}]", errors)


def validate_openapi_document(doc: Any) -> List[str]:
    errors: List[str] = []
    if not isinstance(doc, dict):
        return ["Root document must be a YAML mapping"]

    version = doc.get("openapi")
    if not isinstance(version, str) or not version.startswith("3.0."):
        errors.append(f"Invalid or missing 'openapi' version (expected 3.0.x): {version!r}")

    info = doc.get("info")
    if not isinstance(info, dict):
        errors.append("Missing required 'info' object")
    else:
        if not isinstance(info.get("title"), str) or not info["title"].strip():
            errors.append("Missing or empty 'info.title'")
        if not isinstance(info.get("version"), str) or not info["version"].strip():
            errors.append("Missing or empty 'info.version'")

    paths = doc.get("paths")
    if not isinstance(paths, dict) or len(paths) == 0:
        errors.append("Missing or empty 'paths' object")
    else:
        for path_key, path_item in paths.items():
            if not isinstance(path_key, str) or not path_key.startswith("/"):
                errors.append(f"Path '{path_key}' must start with '/'")
            if not isinstance(path_item, dict):
                errors.append(f"Path '{path_key}' value must be a mapping")
                continue
            for method, op in path_item.items():
                if method.lower() in VALID_HTTP_METHODS:
                    if not isinstance(op, dict):
                        errors.append(f"{path_key}.{method}: operation must be a mapping")
                        continue
                    responses = op.get("responses")
                    if not isinstance(responses, dict) or len(responses) == 0:
                        errors.append(f"{path_key}.{method}: missing or empty 'responses'")

    _walk_refs_and_schemas(doc, doc, "", errors)
    return errors


def validate_openapi_file(path: str) -> List[str]:
    try:
        with open(path, "r", encoding="utf-8") as f:
            doc = yaml.safe_load(f)
    except Exception as exc:
        return [f"Failed to parse YAML file '{path}': {exc}"]
    return validate_openapi_document(doc)


def main() -> int:
    if len(sys.argv) < 2:
        print("Usage: validate_openapi.py <path-to-openapi.yaml>", file=sys.stderr)
        return 2
    spec_path = sys.argv[1]
    errors = validate_openapi_file(spec_path)
    if errors:
        print(f"OpenAPI validation FAILED for {spec_path}:", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1
    print(f"OpenAPI validation PASSED for {spec_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
