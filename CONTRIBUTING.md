# Contributing to XRKineScope

Ideas and contributions are welcome—bug reports, docs, small fixes, and feature work. Open an issue to talk through an idea, or pick up a [good first issue](https://github.com/UIUC-Robotics/XRKineScope/labels/good%20first%20issue) if you want a concrete starting point.

Students with read access can contribute through a fork. You can use Git or GitHub Desktop for the steps below. Maintainers use Graphite for their own stacks.

1. Fork the shared repository on GitHub. Clone your fork and create a branch from the shared repository’s current `main`.
2. Make one focused change. Follow the [test instructions](README.md#tests) and check the [CI workflow](.github/workflows/ci.yml) for the commands used on your branch. The browser tests use a simulated camera.
3. Commit your change and push the branch to your fork. Open a pull request with the shared repository’s `main` as the base and your fork’s branch as the head.
4. Describe what changed, how you tested it, and any lab hardware needed to reproduce the result. Link the issue if there is one.
5. Check the CI result on the pull request. If GitHub requests approval to run the workflow, a maintainer can review the change and approve the run. Push review fixes to the same branch to update the pull request.
