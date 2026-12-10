"""Editor Studio (issue #599): the cut list for a recording, and its publishing kit.

There is no agent loop here. The cut is one structured call over the
transcript (the lowest rung that works), and everything the model says is
checked against the words before a person sees it:

- ``schema.py``     the cut kinds, the three levels, and what the model returns
- ``transcript.py`` the words: how they are shown to the model and compared
- ``cuts.py``       the proposal: prompt, call, then every cut pinned to its words
- ``kit.py``        titles and a description for the cut that was applied

Nothing here cuts anything. A cut list is text; the person's computer turns it
into ranges and a video (the desktop shell's render helper), and only after
they press Apply (``service/editor.py``). Framework-free: these modules reach
a model through ``agents.core.lc`` and import no harness.
"""
