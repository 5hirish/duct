"""`scripts/check_env.py` refuses an env file whose values cannot work.

Every setting has a default, so a wrong value never fails a deploy: the feature
behind it goes quiet. Production sent no analytics for weeks because
``POSTHOG_API_KEY`` held a personal key where the project token belongs, and
nothing between the file and the server looked. These are the shapes the check
holds, and the one promise its output makes: names, never values.

Fixture values are built at run time, so no key-shaped literal sits in the repo
for the leak scanner to find.
"""

from __future__ import annotations

import base64
import importlib.util
import sys
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parents[2] / "scripts"


def _load():
    sys.path.insert(0, str(SCRIPTS))
    try:
        spec = importlib.util.spec_from_file_location("check_env", SCRIPTS / "check_env.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        return module
    finally:
        sys.path.remove(str(SCRIPTS))


check_env = _load()

PROJECT_TOKEN = "phc_" + "a" * 40
PERSONAL_KEY = "phx_" + "a" * 40
FERNET_KEY = base64.urlsafe_b64encode(bytes(32)).decode()
R2_COMPLETE = {name: "set" for name in check_env.R2_SETTINGS}


def _named(lines: list[str], name: str) -> list[str]:
    return [line for line in lines if name in line]


def test_a_personal_posthog_key_is_refused():
    problems = check_env.find_problems({"POSTHOG_API_KEY": PERSONAL_KEY})
    assert _named(problems, "POSTHOG_API_KEY")
    assert "phc_" in problems[0]  # says which kind belongs there


def test_a_project_token_passes():
    assert check_env.find_problems({"POSTHOG_API_KEY": PROJECT_TOKEN}) == []


def test_an_encryption_key_that_fernet_would_reject_is_refused():
    assert _named(check_env.find_problems({"CREDENTIALS_ENCRYPTION_KEY": "not-a-key"}), "CREDENTIALS_ENCRYPTION_KEY")
    assert check_env.find_problems({"CREDENTIALS_ENCRYPTION_KEY": FERNET_KEY}) == []


def test_half_an_r2_config_names_what_is_missing():
    partial = {name: "set" for name in check_env.R2_SETTINGS if "ACCESS_KEY" not in name}
    problems = check_env.find_problems(partial)
    assert len(problems) == 1
    assert "R2_ACCESS_KEY_ID" in problems[0] and "R2_SECRET_ACCESS_KEY" in problems[0]
    assert check_env.find_problems(R2_COMPLETE) == []


@pytest.mark.parametrize("name", ["API_PUBLIC_URL", "FRONTEND_ORIGIN"])
def test_a_loopback_address_is_refused_on_a_server_and_fine_on_a_laptop(name):
    values = {name: "http://localhost:8002"}
    assert _named(check_env.find_problems(values, hosted=True), name)
    assert check_env.find_problems(values, hosted=False) == []


def test_an_empty_value_is_unset_not_wrong():
    assert check_env.find_problems({"POSTHOG_API_KEY": "", "CREDENTIALS_ENCRYPTION_KEY": "  "}) == []


def test_a_name_nothing_reads_is_a_note_not_a_problem():
    values = {"POSTHOG_API_KEY": PROJECT_TOKEN, "POSTHOG_APY_KEY": PROJECT_TOKEN}
    assert check_env.find_problems(values) == []
    assert _named(check_env.find_notes(values), "POSTHOG_APY_KEY")


def test_every_documented_setting_is_a_known_name():
    known = check_env.known_names()
    documented = {key.upper() for key in check_env.parse_dotenv_file(check_env.ENV_EXAMPLE)}
    assert documented <= known
    # Settings the template leaves to config.py's comments are known too.
    assert set(check_env.R2_SETTINGS) <= known


def test_a_name_set_twice_is_a_problem(tmp_path):
    path = tmp_path / "env"
    path.write_text(f"APP_ENV=production\nPOSTHOG_API_KEY={PROJECT_TOKEN}\nAPP_ENV=staging\n")
    problems, _ = check_env.check_file(path)
    assert _named(problems, "APP_ENV")


def test_no_value_is_ever_printed(tmp_path, capsys):
    secret = "s3cr3t-" + "z" * 30
    weak = "qx7-weak"
    path = tmp_path / "env"
    path.write_text(
        f"POSTHOG_API_KEY={PERSONAL_KEY}\nCREDENTIALS_ENCRYPTION_KEY={secret}\nDUCT_JWT_SECRET={weak}\n"
        f"API_PUBLIC_URL=http://localhost:8002\nMADE_UP_NAME={secret}\n"
    )
    problems, notes = check_env.check_file(path)
    check_env.report(path, problems, notes)
    printed = capsys.readouterr()
    for value in (PERSONAL_KEY, secret, weak, "localhost:8002"):
        assert value not in printed.out + printed.err
    assert len(problems) == 4
