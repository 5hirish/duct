"""Tools any agent can mount, whatever it is for.

- ``execution_tools.py`` staged changes to a connected account: propose, inspect, roll back
- ``media.py``           make and change pictures and clips on the person's own keys
- ``media_files.py``     what a picture or clip file is, from its bytes
- ``discover.py``        search TikTok, behind a yes
- ``results.py``         the shapes a tool answers in

A tool belongs here when it would read the same in an agent that has never
heard of a post, a plan or an audit. What it needs to know about the place it
works in comes in through a small port (``media.MediaHome``), never an import.
"""
