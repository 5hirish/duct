"""Changing a video that exists: cut, join, reshape, and cut by the words said.

The other half of making video. ``agents/tools/media.py`` asks a model for a
shot nobody filmed, and every second is paid for. This edits real footage: it
runs on the person's computer (``engine/``, through the desktop app), costs
nothing, and what is in the picture stays what was filmed.

- ``plan.py``      an edit as data: pieces, shape, music, pictures, made into
                   the plan the render helper takes. Pure
- ``words.py``     what is said and when: shown to a model, compared, kept
- ``cut_list.py``  the vocabulary of a cut list
- ``cuts.py``      a cut list asked of a model, then held to the words
- ``tools.py``     the tools an agent mounts

Editor Studio's screen uses the same words, cut list and rules
(``service/editor.py``). Two promises hold for both. The original is never
touched: an edit is a new file. And a cut list is a proposal: only the person's
Apply cuts by it, and no tool here can press that.

Nothing here imports an agent or a framework.
"""
