import json

import pytest

from research_vault.cli import main
from research_vault.config import Config
from research_vault.project_settings import inspect_project, save_project
from research_vault.storage import VaultError
from research_vault.zotero import Zotero


@pytest.fixture
def catalog(monkeypatch):
    def listing(client, route):
        assert route == "collections"
        assert client.prefix == "users/0"
        return [
            {"key": "COLLECT1", "data": {"name": "Papers", "parentCollection": False}},
            {"key": "CHILD001", "data": {"name": "Thermodynamics", "parentCollection": "COLLECT1"}},
        ]

    monkeypatch.setattr(Zotero, "listing", listing)


def test_project_setup_bootstraps_config_and_registers_work_through_cli(tmp_path, catalog, capsys):
    source = tmp_path / "my draft.tex"
    source.write_text(r"\section{Methods}")
    args = ["--vault", str(tmp_path), "settings"]
    assert main([*args, "project"]) == 0
    report = json.loads(capsys.readouterr().out)
    assert report["collections"][1] == {
        "key": "CHILD001",
        "name": "Papers / Thermodynamics",
    }
    request = {
        "plan_token": report["plan_token"],
        "zotero": {
            "library": "users/0",
            "collection_key": "CHILD001",
            "include_subcollections": True,
        },
        "source_roots": ["."],
        "works": [
            {
                "id": "draft",
                "title": "Draft",
                "document_type": "manuscript",
                "status": "draft",
                "source_type": "latex",
                "source_path": source.name,
            }
        ],
    }
    folder = tmp_path / ".pipeline"
    folder.mkdir()
    request_id = "a" * 32
    staged = folder / f"settings-request-{request_id}.json"
    staged.write_text(json.dumps(request))
    assert main([*args, "save-project", "--request-id", request_id]) == 0
    assert not staged.exists()
    cfg = Config.load(tmp_path)
    assert cfg.zotero == request["zotero"]
    assert cfg.works() == request["works"]
    assert source.read_text() == r"\section{Methods}"
    assert not (folder / "state.json").exists()


def test_personal_works_can_be_loaded_and_saved_before_zotero_setup(vault, monkeypatch, capsys):
    root, source, *_ = vault
    config = root / "config.yaml"
    before = config.read_text().replace("COLLECT1", "REPLACE_ME")
    config.write_text(before)
    manuscript = source / "draft.tex"
    manuscript.write_text("Synthetic draft.")

    def unexpected_zotero_call(*_):
        pytest.fail("Personal work setup must not contact Zotero")

    monkeypatch.setattr(Zotero, "listing", unexpected_zotero_call)
    args = ["--vault", str(root), "settings"]
    assert main([*args, "project", "--no-collections"]) == 0
    report = json.loads(capsys.readouterr().out)
    request = {
        "plan_token": report["plan_token"],
        "source_roots": report["source_roots"],
        "works": [
            {
                "id": "draft",
                "title": "Draft",
                "document_type": "manuscript",
                "status": "draft",
                "source_type": "latex",
                "source_path": str(manuscript),
            }
        ],
    }
    folder = root / ".pipeline"
    folder.mkdir(exist_ok=True)
    request_id = "b" * 32
    (folder / f"settings-request-{request_id}.json").write_text(json.dumps(request))
    assert main([*args, "save-project", "--request-id", request_id]) == 0
    assert Config.load(root, allow_unconfigured=True).works() == request["works"]
    assert config.read_text() == before


def test_unverified_collection_and_stale_settings_cannot_save(vault, catalog):
    root, *_ = vault
    path = root / "config.yaml"
    path.write_text(path.read_text().replace("COLLECT1", "REPLACE_ME"))
    cfg = Config.load(root, allow_unconfigured=True)
    report = inspect_project(cfg)
    request = {k: report[k] for k in ("plan_token", "zotero", "source_roots", "works")}
    request["zotero"]["collection_key"] = "UNKNOWN1"
    before = path.read_bytes()
    with pytest.raises(VaultError, match="not found"):
        save_project(cfg, request)
    assert path.read_bytes() == before
    path.write_bytes(before + b"# Local edit\n")
    request["zotero"]["collection_key"] = "COLLECT1"
    with pytest.raises(VaultError, match="Configuration changed"):
        save_project(cfg, request)
    request["plan_token"] = inspect_project(cfg)["plan_token"]
    save_project(cfg, request)
    assert Config.load(root).zotero["collection_key"] == "COLLECT1"
    assert b"# Local edit" in path.read_bytes()


def test_initialized_vault_can_edit_works_offline_without_switching_collection(vault, monkeypatch):
    root, source, _, _, pipeline = vault
    pipeline.sync()

    def offline(*_):
        raise VaultError("Zotero unavailable")

    monkeypatch.setattr(Zotero, "listing", offline)
    cfg = Config.load(root)
    report = inspect_project(cfg)
    assert report["collection_locked"]
    assert report["collection_error"] == "Zotero unavailable"
    request = {k: report[k] for k in ("plan_token", "zotero", "source_roots", "works")}
    request["zotero"]["collection_key"] = "CHILD001"
    with pytest.raises(VaultError, match="tied to its Zotero collection"):
        save_project(cfg, request)
    request["zotero"]["collection_key"] = "COLLECT1"
    path = source / "draft.tex"
    path.write_text("Draft")
    request["works"] = [
        {
            "id": "draft",
            "title": "Draft",
            "document_type": "manuscript",
            "status": "draft",
            "source_type": "latex",
            "source_path": str(path),
        }
    ]
    before = (root / ".pipeline/state.json").read_bytes()
    save_project(cfg, request)
    assert cfg.works() == request["works"]
    assert (root / ".pipeline/state.json").read_bytes() == before


def test_invalid_work_rejects_entire_registration(vault, catalog):
    root, _, _, _, pipeline = vault
    cfg = pipeline.config
    report = inspect_project(cfg)
    request = {k: report[k] for k in ("plan_token", "zotero", "source_roots", "works")}
    request["works"] = [
        {
            "id": "draft",
            "title": "Draft",
            "document_type": "manuscript",
            "status": "draft",
            "source_type": "latex",
            "source_path": str(root / "outside.tex"),
        }
    ]
    with pytest.raises(VaultError, match="outside configured source_roots"):
        save_project(cfg, request)
    assert not (root / "works.yaml").exists()


def test_project_setup_can_restore_the_original_bound_collection(vault, catalog):
    root, _, _, _, pipeline = vault
    pipeline.sync()
    path = root / "config.yaml"
    path.write_text(path.read_text().replace("COLLECT1", "CHILD001"))
    cfg = Config.load(root)
    report = inspect_project(cfg)
    assert report["collection_needs_repair"]
    request = {k: report[k] for k in ("plan_token", "zotero", "source_roots", "works")}
    request["zotero"]["collection_key"] = "COLLECT1"
    updated = save_project(cfg, request)
    assert updated["collection_locked"]
    assert not updated["collection_needs_repair"]


def test_papers_are_chosen_from_a_collection_before_it_is_saved(tmp_path, catalog, monkeypatch):
    asked = []

    def members(client):
        asked.append((client.config.zotero["collection_key"], client.config.zotero["library"]))
        item = {
            "title": "Stochastic Energetics",
            "date": "1998",
            "creators": [{"creatorType": "author", "lastName": "Sekimoto"}],
        }
        return {"PAPER001": {"key": "PAPER001", "data": item}}, {}

    monkeypatch.setattr(Zotero, "members", members)
    config = Config.load(tmp_path, allow_unconfigured=True)
    report = inspect_project(
        config, "users/0", list_collections=False, list_literature=True, collection="CHILD001"
    )
    assert asked == [("CHILD001", "users/0")] and report["literature_source"] == "zotero"
    assert report["literature"] == [
        {
            "key": "PAPER001",
            "title": "Stochastic Energetics",
            "byline": "Sekimoto 1998",
            "tagged": False,
            "read_as": None,
        }
    ]
    request = {
        "plan_token": report["plan_token"],
        "zotero": {
            "library": "users/0",
            "collection_key": "CHILD001",
            "include_subcollections": False,
        },
        "source_roots": [],
        "works": [],
        "full": ["PAPER001"],
        "summary_only": [],
        "include_new": False,
    }
    saved = save_project(config, request)
    assert saved["full"] == ["PAPER001"] and saved["include_new"] is False
    config = Config.load(tmp_path)
    assert config.reading_role("PAPER001", {}) == "literature"
    assert config.reading_role("PAPER002", {}) is None
    with pytest.raises(VaultError, match="literature.full"):
        save_project(config, {**request, "plan_token": saved["plan_token"], "full": ["not a key"]})
