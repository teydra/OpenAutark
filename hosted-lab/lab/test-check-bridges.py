from pathlib import Path
import tempfile, sqlite3, shutil, subprocess, sys
old = Path(sys.argv[1])
script = Path(__file__).with_name("check-bridges.py")
root = Path(tempfile.mkdtemp(prefix="s91-bridges-test-"))
launch, stop = 1_800_000_000_000, 1_800_000_005_000
cases = {
    "retained": (0, (1, 1, 1, 0)),
    "claimed": (0, (1, 1, 1, 0)),
    "consumed": (0, (1, 1, 0, 1)),
    "missing_marker": (1, (0, 1, 1, 0)),
    "bad_relative_path": (1, (0, 1, 1, 0)),
    "missing_markdown": (1, (0, 1, 1, 0)),
    "wrong_title": (1, (0, 1, 1, 0)),
    "wrong_body": (1, (0, 1, 1, 0)),
    "bad_settings": (1, (1, 0, 1, 0)),
    "rejected_settings": (1, (1, 0, 1, 0)),
    "wake_changed": (1, (1, 1, 0, 0)),
    "wake_missing": (1, (1, 1, 0, 0)),
    "wake_old_match": (1, (1, 1, 0, 0)),
    "wake_running_match": (1, (1, 1, 0, 0)),
    "wake_other_chat": (1, (1, 1, 0, 0)),
    "wake_two_matches": (1, (1, 1, 0, 0)),
    "wake_end_before_start": (1, (1, 1, 0, 0)),
}
for name, (exit_code, wanted) in cases.items():
    p = root / name
    (p / "memory" / "company").mkdir(parents=True)
    file = p / "after.db"
    shutil.copyfile(old, file)
    with sqlite3.connect(file) as c:
        c.execute("UPDATE meta SET value='109' WHERE key='schema'")
        kid,title,body = c.execute("SELECT id,title,body FROM knowledge").fetchone()
        c.execute("DELETE FROM knowledge")
        if name != "missing_marker":
            marker = "company/../note.md" if name == "bad_relative_path" else "company/note.md"
            c.execute("INSERT INTO meta(key,value) VALUES (?,?)", ("memory.old-id."+kid, marker))
        c.execute("DELETE FROM settings")
        if name == "claimed":
            c.execute("UPDATE wakes SET id=id||'.claimed'")
        if name == "wake_changed":
            c.execute("UPDATE wakes SET note='anders'")
        if name == "consumed" or name.startswith("wake_") and name not in ("wake_changed",):
            agent,task,chat,reason = c.execute("SELECT agent_id,task_id,conversation_id,reason FROM wakes").fetchone()
            c.execute("DELETE FROM wakes")
            if name != "wake_missing":
                start = launch - 1 if name == "wake_old_match" else launch + 500
                end = None if name == "wake_running_match" else (launch + 250 if name == "wake_end_before_start" else stop - 300)
                status = "running" if name == "wake_running_match" else "done"
                convo = "conv_demo_dm" if name == "wake_other_chat" else chat
                for n in range(2 if name=="wake_two_matches" else 1):
                    c.execute("INSERT INTO runs(id,agent_id,task_id,conversation_id,trigger,status,started_at,ended_at) VALUES (?,?,?,?,?,?,?,?)",
                              (f"run_test_{n}",agent,task,convo,reason,status,start,end))
    if name != "missing_markdown":
        a_title = title + " falsch" if name == "wrong_title" else title
        if name == "claimed":
            import json
            a_title = json.dumps(a_title, ensure_ascii=False)
        a_body = body + " falsch" if name == "wrong_body" else body
        (p/"memory/company/note.md").write_bytes(f"---\ntitle: {a_title}\nkind: fact\n---\n\n{a_body}\n".encode("utf-8"))
    lang = "fr" if name=="bad_settings" else "de"
    comment = "// Not applied (test)\n" if name=="rejected_settings" else ""
    (p/"settings.json").write_bytes(f'// header\n{{\n{comment}"profile":{{"language":"{lang}","name":"S91 Brueckenprofil (erfunden)"}}\n}}\n'.encode("utf-8"))
    r = subprocess.run([sys.executable, "-I", "-X", "utf8", str(script), str(old), str(file), str(p), str(launch), str(stop)], capture_output=True, text=True)
    expect = [f"check={k} count={v}" for k,v in zip(("memory_content","settings_content","wake_retained","wake_run_evidence"), wanted)]
    assert r.returncode==exit_code and r.stdout.splitlines()==expect and not r.stderr, (name,r.returncode)
    print("PASS",name)
print(f"Passed {len(cases)} synthetic checks (no application start)")
