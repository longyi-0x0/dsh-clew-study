# Clew for DeepSeek Harness

Clew 1.1.0 adapted as a DeepSeek Harness plugin. It includes the 2D and 3D learning graphs, AI tutoring, reviewed changes to the graph, quizzes, learning progress, and Obsidian import and export. The plugin bundles its own backend and stores its workspace in the `clew` directory under `DSH_HOME` (normally `~/.dsh`). It uses models configured in DSH and can run with the Clew desktop app closed.

## Install

The prebuilt package targets Apple Silicon macOS. It was tested with DSH 0.2.2-rc.5. Download the `.tgz` from [GitHub Releases](https://github.com/longyi-0x0/dsh-clew-study/releases/latest), then run:

```sh
dsh plugin --profile desktop add /absolute/path/to/dsh-clew-study-1.0.2.tgz
```

On a Mac with DSH installed as a desktop app, use the bundled CLI if `dsh` is unavailable on your PATH:

```sh
"/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh" \
  plugin --profile desktop add /absolute/path/to/dsh-clew-study-1.0.2.tgz
```

Restart DSH and open **Clew** in the sidebar. The Web UI uses the same command with the `web` profile. To move a graph from the original Clew app, export a graph package and import it in the plugin. Obsidian exports download as ZIP archives.

## Build

On Apple Silicon macOS, use Node 24, npm, uv, and Python 3.12.

```sh
git clone --recurse-submodules https://github.com/longyi-0x0/dsh-clew-study.git
cd dsh-clew-study
./build.sh
```

`upstream/` is a Git submodule pointing at the original Clew repository. This repository pins a specific Clew commit and keeps its changes to Clew in `patches/clew-dsh.patch`. The build applies that patch to a temporary copy of the checked-out commit and writes the installable archive to the repository root. An existing Git clone can initialize the submodule with `git submodule update --init -- upstream`. GitHub’s generated source archives omit submodules, so use a Git clone when building.

## Update Clew upstream

Fetch the upstream tags, then check out the release you want to evaluate. Replace `<release-tag>` with the tag name.

```sh
git -C upstream fetch --tags origin
git -C upstream switch --detach '<release-tag>'
./build.sh
```

If the patch fails to apply, replay it in a temporary worktree and resolve the conflicts there. The full blob IDs in the patch let Git attempt a three-way merge using the referenced upstream revisions.

```sh
patch_file="$PWD/patches/clew-dsh.patch"
patch_worktree="$(mktemp -d)"
git -C upstream worktree add --detach "$patch_worktree" HEAD
git -C "$patch_worktree" apply --3way "$patch_file"
```

After resolving any conflicts, regenerate the patch against the new upstream commit. Stage any newly added files in the temporary worktree so Git includes them in the diff.

```sh
git -C "$patch_worktree" add -A
git -C "$patch_worktree" diff --cached --binary --full-index HEAD > "$patch_file"
git -C upstream worktree remove --force "$patch_worktree"
./build.sh
```

Once the package builds, commit the new submodule pointer and any patch updates together.

```sh
git add upstream patches/clew-dsh.patch
git commit -m "Update Clew upstream"
```

## License

The project retains the MIT license and attribution for the original [Clew 1.1.0](https://github.com/miuuyy/Clew/tree/v1.1.0) by Aleksandr Vechenkov. See [LICENSE](LICENSE).
