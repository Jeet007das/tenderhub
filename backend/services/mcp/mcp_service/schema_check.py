"""A small JSON Schema subset, enough for tool inputs: object of scalar or scalar-array properties.

Supported keywords: type (string|integer|number|boolean|array), enum, minimum, maximum, maxLength,
items.type, description, required. Unknown arguments are rejected. Numeric strings are coerced and a
comma-separated string is accepted for arrays, because language models often send them that way.
"""

from __future__ import annotations

import re
from typing import Any

SCALAR_TYPES = {"string", "integer", "number", "boolean"}
NAME = re.compile(r"^[a-z_][a-z0-9_]{0,40}$")
MAX_STRING = 500


class SchemaError(ValueError):
    pass


def check_schema(schema: Any) -> dict[str, Any]:
    """Validate a tool's input_schema definition. Returns it unchanged."""
    if not isinstance(schema, dict) or schema.get("type") != "object":
        raise SchemaError("input_schema must be a JSON Schema object with type 'object'")
    props = schema.get("properties", {})
    if not isinstance(props, dict) or len(props) > 20:
        raise SchemaError("properties must be an object with at most 20 entries")
    for name, spec in props.items():
        if not NAME.match(name):
            raise SchemaError(f"property name '{name}' must match {NAME.pattern}")
        if not isinstance(spec, dict):
            raise SchemaError(f"property '{name}' must be an object")
        kind = spec.get("type")
        if kind == "array":
            items = spec.get("items", {})
            if not isinstance(items, dict) or items.get("type", "string") not in SCALAR_TYPES:
                raise SchemaError(f"array property '{name}' must have scalar items")
        elif kind not in SCALAR_TYPES:
            raise SchemaError(f"property '{name}' has unsupported type {kind!r}")
        if "enum" in spec and not isinstance(spec["enum"], list):
            raise SchemaError(f"enum of '{name}' must be a list")
    required = schema.get("required", [])
    if not isinstance(required, list) or any(r not in props for r in required):
        raise SchemaError("required must list existing properties")
    return schema


def _coerce_scalar(name: str, kind: str, value: Any, spec: dict[str, Any]) -> Any:
    if kind == "string":
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            value = str(value)
        if not isinstance(value, str):
            raise SchemaError(f"'{name}' must be a string")
        limit = int(spec.get("maxLength", MAX_STRING))
        if len(value) > limit:
            raise SchemaError(f"'{name}' is longer than {limit} characters")
    elif kind in {"integer", "number"}:
        if isinstance(value, str):
            try:
                value = float(value) if kind == "number" else int(value)
            except ValueError as exc:
                raise SchemaError(f"'{name}' must be a {kind}") from exc
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise SchemaError(f"'{name}' must be a {kind}")
        if kind == "integer":
            if isinstance(value, float) and not value.is_integer():
                raise SchemaError(f"'{name}' must be an integer")
            value = int(value)
        if "minimum" in spec and value < spec["minimum"]:
            raise SchemaError(f"'{name}' must be at least {spec['minimum']}")
        if "maximum" in spec and value > spec["maximum"]:
            raise SchemaError(f"'{name}' must be at most {spec['maximum']}")
    elif kind == "boolean":
        if isinstance(value, str) and value.lower() in {"true", "false"}:
            value = value.lower() == "true"
        if not isinstance(value, bool):
            raise SchemaError(f"'{name}' must be true or false")
    if "enum" in spec and value not in spec["enum"]:
        raise SchemaError(f"'{name}' must be one of {', '.join(map(str, spec['enum']))}")
    return value


def validate_arguments(schema: dict[str, Any], arguments: Any) -> dict[str, Any]:
    if arguments is None:
        arguments = {}
    if not isinstance(arguments, dict):
        raise SchemaError("arguments must be an object")
    props: dict[str, Any] = schema.get("properties", {})
    unknown = sorted(set(arguments) - set(props))
    if unknown:
        raise SchemaError(f"unknown argument(s): {', '.join(unknown)}")
    clean: dict[str, Any] = {}
    for name, value in arguments.items():
        if value is None:
            continue
        spec = props[name]
        kind = spec.get("type")
        if kind == "array":
            if isinstance(value, str):
                value = [v.strip() for v in value.split(",") if v.strip()]
            if not isinstance(value, list) or len(value) > 50:
                raise SchemaError(f"'{name}' must be a list of at most 50 values")
            item_spec = spec.get("items", {"type": "string"})
            clean[name] = [_coerce_scalar(name, item_spec.get("type", "string"), v, item_spec) for v in value]
        else:
            clean[name] = _coerce_scalar(name, kind, value, spec)
    missing = [r for r in schema.get("required", []) if r not in clean]
    if missing:
        raise SchemaError(f"missing required argument(s): {', '.join(missing)}")
    return clean
