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

On Apple Silicon macOS, use Node 24, npm, uv, and Python 3.12. Run `./build.sh` from the repository root. The resulting npm archive contains the built UI and bundled Python runtime.

## License

The project retains the MIT license and attribution for the original [Clew 1.1.0](https://github.com/miuuyy/Clew/tree/v1.1.0) by Aleksandr Vechenkov. See [LICENSE](LICENSE).
