"""Targeted YAML edits for plugin settings."""

import yaml

from .storage import VaultError


def replace_yaml_field(text, key, value):
    """Replace an entire top-level YAML field while preserving neighboring settings."""
    field = yaml.safe_dump({key: value}, sort_keys=False, allow_unicode=True)
    if text is None:
        return field
    node = yaml.compose(text)
    if not isinstance(node, yaml.MappingNode) or node.flow_style:
        return yaml.safe_dump(
            {**yaml.safe_load(text), key: value}, sort_keys=False, allow_unicode=True
        )
    keys = [index for index, (name, _) in enumerate(node.value) if name.value == key]
    if len(keys) > 1:
        raise VaultError(f"Duplicate {key} fields")
    if not keys:
        end = node.end_mark.index
        prefix = text[:end]
        return prefix.rstrip("\n") + "\n" + field + text[end:]
    index = keys[0]
    name, old = node.value[index]
    start = name.start_mark.index - name.start_mark.column
    end = old.end_mark.index
    if old.end_mark.column:
        end = text.find("\n", end)
        end = len(text) if end < 0 else end + 1
    else:
        for line in reversed(text[start:end].splitlines(keepends=True)):
            if line.strip() and not line.lstrip().startswith("#"):
                break
            end -= len(line)
    return text[:start] + field + text[end:]
