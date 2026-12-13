"""The QA agent: a person to talk to Duct's agents, and a reviewer to read what
came of it. Run by hand when a change touches reasoning, orchestration or an
artifact; the gate in ``tests/eval/gate.py`` stays the one that runs on every
pull request. How to use it: ``docs/engineering/qa-agent.md``.

* ``scenario``  a person with a problem, and the yes/no checks they never see
* ``worlds``    the fictional business Duct is connected to
* ``host``      Duct on a throwaway database, answering from that world
* ``tester``    what the person says next
* ``evidence``  the finished chat as text that can be searched, and measured
* ``review``    six reviewers, the verdict our code makes of them, the report
"""
