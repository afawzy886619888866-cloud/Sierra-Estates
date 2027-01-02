# CI run probe, 2027-01-02

A scratch branch to reproduce one thing: a push to an open pull request that
starts no workflow run at all. Nothing here is a fix; this file exists so the
branch has a diff.

Commit A opened the pull request. Commit B is the push under test.

Commit B: the push under test, made while commit A CI is still running.
