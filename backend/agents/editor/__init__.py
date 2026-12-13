"""Editor Studio (issue #599): what is its own beside the shared video tools.

``kit.py`` writes what goes beside a finished video: titles, a description and
tags, from what is still said after the cuts. Working out the cuts themselves
is not the screen's alone (the canvas agent does it too), so the words, the cut
list and its rules are in ``agents/tools/video``.

There is no agent loop here: each is one structured call, the lowest rung that
works. Nothing here cuts anything: a cut list is text, and the person's
computer turns it into a video only after they press Apply
(``service/editor.py``). Framework-free.
"""
