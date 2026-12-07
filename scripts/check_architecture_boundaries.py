#!/usr/bin/env python3
"""Check the Atlas Python and web feature import boundaries."""

from __future__ import annotations

import argparse
import ast
import re
from pathlib import Path


DOMAIN_FORBIDDEN_ROOTS = {"fastapi", "sqlalchemy", "celery", "boto3", "botocore", "redis"}
WEB_EXTENSIONS = {".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs"}
IMPORT_SPECIFIER = re.compile(r"(?:\bfrom\s+|\bimport\s*\()\s*[\"']([^\"']+)[\"']")


def _python_imports(path: Path) -> list[tuple[str, int]]:
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    imports: list[tuple[str, int]] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            imports.extend((alias.name, node.lineno) for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            imports.append((node.module or "", node.lineno))
    return imports


def _target_feature(path: Path, specifier: str, web_root: Path) -> str | None:
    normalized = specifier.replace("\\", "/")
    if normalized.startswith(("@/", "~/")):
        normalized = normalized[2:]
        parts = normalized.split("/")
    elif normalized.startswith("."):
        candidate = (path.parent / normalized).resolve()
        try:
            parts = candidate.relative_to(web_root.resolve()).parts
        except ValueError:
            return None
    else:
        parts = normalized.split("/")
    if "features" not in parts:
        return None
    index = parts.index("features")
    return parts[index + 1] if index + 1 < len(parts) else "<feature-root>"


def _is_public_feature_entry(path: Path, specifier: str, web_root: Path) -> bool:
    normalized = specifier.replace("\\", "/")
    if normalized.startswith(("@/", "~/")):
        candidate = web_root / normalized[2:]
    elif normalized.startswith("."):
        candidate = path.parent / normalized
    else:
        candidate = web_root / normalized
    candidate = candidate.resolve()
    if candidate.is_file():
        return candidate.stem == "index"
    return candidate.is_dir() and any((candidate / f"index{suffix}").is_file() for suffix in (".ts", ".tsx", ".js", ".jsx"))


def check_boundaries(root: Path) -> list[str]:
    errors: list[str] = []
    api_modules = root / "apps/api/app/modules"
    domain_files = set(api_modules.rglob("domain.py"))
    attribution = api_modules / "analytics/attribution.py"
    if attribution.is_file():
        domain_files.add(attribution)
    for path in sorted(domain_files):
        for imported, line in _python_imports(path):
            top_level = imported.split(".", 1)[0]
            if top_level in DOMAIN_FORBIDDEN_ROOTS:
                errors.append(f"{path.relative_to(root)}:{line}: domain imports forbidden adapter {imported}")

    workers = [root / "apps/api/app/tasks.py"]
    workers.extend(api_modules.rglob("jobs.py"))
    workers.extend(api_modules.rglob("worker.py"))
    workers.extend(api_modules.rglob("service.py"))
    for path in sorted(set(workers)):
        if not path.is_file():
            continue
        for imported, line in _python_imports(path):
            if (
                imported.split(".", 1)[0] == "fastapi"
                or imported.startswith("app.http")
                or imported.endswith(".router")
            ):
                errors.append(f"{path.relative_to(root)}:{line}: worker imports HTTP adapter {imported}")

    web_root = root / "apps/web"
    shared = web_root / "shared"
    for path in sorted(shared.rglob("*")):
        if not path.is_file() or path.suffix not in WEB_EXTENSIONS:
            continue
        for match in IMPORT_SPECIFIER.finditer(path.read_text(encoding="utf-8")):
            target = _target_feature(path, match.group(1), web_root)
            if target is not None:
                line = path.read_text(encoding="utf-8")[: match.start()].count("\n") + 1
                errors.append(f"{path.relative_to(root)}:{line}: shared code imports feature {target}")

    features = web_root / "features"
    for path in sorted(features.rglob("*")):
        if not path.is_file() or path.suffix not in WEB_EXTENSIONS:
            continue
        owner = path.relative_to(features).parts[0]
        for match in IMPORT_SPECIFIER.finditer(path.read_text(encoding="utf-8")):
            target = _target_feature(path, match.group(1), web_root)
            if target is not None and target != owner and not _is_public_feature_entry(path, match.group(1), web_root):
                line = path.read_text(encoding="utf-8")[: match.start()].count("\n") + 1
                errors.append(f"{path.relative_to(root)}:{line}: feature {owner} imports feature {target}")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    arguments = parser.parse_args()
    errors = check_boundaries(arguments.root.resolve())
    if errors:
        print("Architecture boundary violations:")
        for error in errors:
            print(f"- {error}")
        return 1
    print("Architecture boundaries are satisfied.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
