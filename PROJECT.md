# GitTree Project Guide

GitTree is a desktop VS Code extension for managing local Git repositories and GitHub.com. Find the bull emblem in **Extensions** or click it in the Activity Bar to open the sidebar. It supports repository setup, everyday Git operations, publishing a local branch to a new GitHub repository, and creating pull requests. See the [quick start](README.md) for installation and first use.

## Requirements and supported workflows

- **Desktop VS Code 1.117 or later.** Install Git and enable VS Code’s built-in Git extension. GitTree requires workspace trust to run repository actions.
- **Local repository setup.** Open a repository or clone by URL using VS Code’s Git flow. To initialize a repository, open a folder in VS Code and select **Initialize Repository**. In a multi-root workspace, choose the folder to initialize.
- **Everyday Git.** Select a repository and review changes in the diff editor. Use **Stage All** to add everything listed under **Working Tree**, or stage and unstage individual files. **Commit Staged** includes the staged changes. GitTree prompts for repository-specific author details when Git reports missing configuration. Resolve conflicted files in VS Code Source Control.
- **Branches and remotes.** Create and switch local branches, fetch from configured remotes, and pull from the current branch’s upstream. The first push of a branch prompts for a writable remote and sets up tracking. Later pushes use the configured upstream.
- **GitHub.com.** Publish new repositories under the signed-in personal account. Pull requests use head and base branches in the same repository. Repository settings, organization-owned repository creation, fork-based pull requests, issues, reviews, and merges are outside version 0.1.0’s scope.

## Publish a new GitHub repository

See the [GitHub workflow diagrams](GITHUB_WORKFLOW.md) for the first upload and later updates.

1. Select **Upload New Repository** at the top of GitTree. With no folder open, choose a project folder and click the button again in that workspace. With a folder open and no repository selected, the button initializes the folder. Use **Stage All** or stage the files you intend to upload individually. Review **Staged Changes** and create a commit on a named branch.
2. Select **Upload New Repository** with the committed local repository selected. Use VS Code’s GitHub sign-in, enter a repository name, select the visibility, and confirm the destination. **Private** is the default. For a repository that already has a remote, use **Push** to update it or choose **Open Another Folder** to upload a different project.
3. GitTree creates the repository, adds its HTTPS URL as `origin`, and uses its GitHub session to push the current branch with upstream tracking. Wait for **Repository published** before opening the repository link. The confirmation includes the destination and identifies the committed history that will be uploaded.
4. If GitHub creates the repository and the first push fails, use **Finish Publishing** on the original branch. GitTree remembers the GitHub repository for that workspace and resumes the remote setup or push. It checks any existing `origin` against the saved destination before pushing.

## Check your GitHub connection

**GitHub account** displays the username of the GitHub session GitTree uses for repository creation and pull requests. **Sign in to GitHub** opens the VS Code sign-in flow. The username refreshes when VS Code reports a GitHub session change.

**Project on GitHub** lists the GitHub repositories linked to the selected local project. The current branch’s tracked repository appears first, followed by the default `origin` connection when present. If the repositories for pulling and pushing differ, GitTree labels both destinations. The repository owner can be a different user or an organization. Git pulls and pushes use the credentials configured for Git, which can differ from the GitTree sign-in session.

## AI Chat

Open **AI Chat** in the sidebar and describe what you want to do. Ask a question such as “What do I need to do before I can push?” or request one action such as “Stage README.md”, “Create a branch called docs”, or “Open a pull request”. The chat can suggest staging a named file, committing staged files, creating or switching branches, fetching, pulling, pushing, starting an upload, or opening the pull request form. Choose **Run Action** to approve the suggestion. GitTree checks the current repository and its state again before running it. For commits, that includes checking whether the staged diff changed after review.

By default, AI Chat uses Ollama running on the same computer as the VS Code extension host. It needs an installed local model and works without an API key or AI subscription. Select **Choose Model** in AI Chat to pick an installed local model. **Automatic** prefers `qwen2.5:3b`, then `llama3.2:3b` or `mistral:7b`, when installed. The picker saves the selection to `gittree.ai.ollamaModel` in User Settings. Switching models clears the conversation and any pending action.

To use the larger Qwen3 model, run `ollama pull qwen3:8b` and select **qwen3:8b** from the picker once the download finishes. GitTree asks Qwen3 to reply with thinking mode disabled for its short Git action requests.

If you prefer a model available through VS Code, set `gittree.ai.provider` to `vscode` in User Settings. The selected provider receives your chat messages, recent replies, and a Git status summary containing the branch name and change counts. GitTree keeps repository contents, diffs, remote URLs, and credentials out of the automatic context. The conversation resets when you change the model setting or select a different local repository.

## Create a pull request

1. Push the feature branch to GitHub. GitTree uses the branch’s upstream to identify the GitHub repository and verifies that the remote tip matches the local commit.
2. Select **New Pull Request** and choose the base branch. GitTree selects the repository’s default branch when it is a valid base.
3. Enter a title and optional description, then select **Create Pull Request**. GitTree shows a link to the new request or an existing open request with the same head and base. Failed submissions leave the form available for correction and retry.

## Troubleshooting

| What you see | What to check |
| --- | --- |
| GitTree is missing from the Activity Bar | In **Extensions**, check that GitTree is installed and enabled in the current VS Code profile. Install the VSIX through **Extensions → … → Install from VSIX** if needed. |
| The Activity Bar still shows an older icon | Upgrade to GitTree 0.1.5 or later and reload the VS Code window. The bull emblem uses the current theme’s icon color, and its position may reset once on upgrade. |
| Repository actions are unavailable | Check workspace trust, the built-in Git extension, and Git installation. Reload VS Code after installing Git. |
| **Commit Staged** is disabled | Stage at least one file, enter a commit message, and resolve any conflicts. |
| **Upload New Repository** asks for a commit | Stage the files to upload, enter a message, and select **Commit Staged**. Open **Upload New Repository** again to continue. |
| AI Chat cannot reach Ollama | Open Ollama or start it with `ollama serve`, then try again. |
| AI Chat cannot find a local Ollama model | Install `qwen2.5:3b` with `ollama pull qwen2.5:3b`, or select an already installed local model using **Choose Model**. |
| The repository exists on GitHub but the files are missing | Return to the original branch and click **Finish Publishing**. GitTree uploads the existing commit to the saved destination. If an earlier version is still waiting for sign-in, reload VS Code after upgrading and retry. |
| **New Pull Request** is unavailable or GitHub rejects it | Check that the branch tracks a GitHub.com remote, its local tip matches the upstream tip, a different base branch exists, and the signed-in account can create pull requests. |

## Architecture

| File | Responsibility |
| --- | --- |
| [`package.json`](package.json) | Extension identity, VS Code compatibility, Activity Bar view, and build scripts. |
| [`src/extension.ts`](src/extension.ts) | Registers the sidebar, tracks the selected repository, runs Git and GitHub actions, and persists unfinished publication state. |
| [`src/git.ts`](src/git.ts) | Declares the subset of VS Code’s built-in Git API v1 that GitTree uses. |
| [`src/github.ts`](src/github.ts) | Resolves GitHub.com remotes and calls the GitHub REST API for repository and pull request operations. |
| [`src/githubPush.ts`](src/githubPush.ts) | Uses a GitTree GitHub session for the first HTTPS push with a credential scoped to the destination and Git process. |
| [`src/chat.ts`](src/chat.ts) | Defines the AI prompt, supported actions, and model response validation. |
| [`src/ollama.ts`](src/ollama.ts) | Lists installed local models and sends chat requests to Ollama over loopback. |
| [`media/sidebar.js`](media/sidebar.js) and [`media/sidebar.css`](media/sidebar.css) | Render the sidebar, display notices, and send user actions to the extension host. |
| [`icon.png`](icon.png) and [`media/gittree.svg`](media/gittree.svg) | Original artwork for the Extensions panel and a simplified, theme-colored version of the emblem for the Activity Bar. |
| `graphify-out/` | Local architecture-analysis output; ignored by Git and excluded from packaged VSIX files. |
| [`SESSION_HANDOFF.md`](SESSION_HANDOFF.md) | Current-session project context, verification results, and continuation notes. |

The sidebar runs in a VS Code webview. It sends actions to the extension host, which validates the selected repository and returns updated view state. Changes made through VS Code Source Control also refresh the sidebar through Git API events. VS Code supplies the GitHub authentication session. The extension host uses the token for GitHub API requests and the first HTTPS push. Subsequent regular pushes and pulls use VS Code and Git’s credential configuration.

## Development and release checks

Use Node.js 22, npm, and the same VS Code and Git setup required for installation.

```sh
npm ci
npm run compile
npm test
npm run package
```

Press **F5** in VS Code to start the **Run GitTree** configuration, then open a disposable folder in the Extension Development Host. Use a local bare repository to check push and pull without contacting GitHub. To check installation, install the generated `gittree-<version>.vsix` in a separate VS Code profile and open the GitTree sidebar.

The initial build was verified in VS Code for initialization, diff viewing, staging, unstaging, staged-only commits, branch creation and switching, and fetch, pull, and push against a local remote. Automated tests cover GitHub remote parsing, repository creation, branch listing and tip verification, pull request creation and duplicate recovery, and retrying publication after a failed first push. GitHub API coverage uses mocked responses.

## Keeping this guide current

Update the relevant sections and add a dated entry under **Change history** in the same work as each project change. Record the resulting behavior, any changed setup or compatibility requirements, and how the change was verified. Keep the quick start aligned when a user-facing workflow changes. The root [`AGENTS.md`](AGENTS.md) carries this instruction for future work in the repository.

## Change history

### 2026-12-09

- Embedded and visually checked PNG flowcharts in [GitHub workflow diagrams](GITHUB_WORKFLOW.md) so the diagrams display in Markdown preview and can be opened directly in VS Code.
- Added [GitHub workflow diagrams](GITHUB_WORKFLOW.md) for the first upload, retrying an incomplete first push, and sending later changes. Checked the button labels against the sidebar and verified the documentation links.

### 2026-12-07

- GitTree 0.1.12 uses the existing GitTree GitHub session for the initial HTTPS push and for **Finish Publishing**. This avoids waiting for a separate VS Code Git sign-in after the GitHub repository has already been created. Tests verified that retry reuses the existing repository and redacts credentials from errors. A real Git push to an authenticated test server verified that the first commit reached the remote and that Git set upstream tracking.
- GitTree 0.1.11 adds **Stage All** beside **Working Tree**. It stages the listed changes in the selected repository and leaves committing and publishing as separate actions. Automated tests passed. A VS Code test verified staging new, modified, and deleted files while keeping an already-staged file and skipping an ignored file.
- GitTree 0.1.10 adds **Choose Model** inside AI Chat for installed Ollama models, including Qwen3 8B. The picker persists the choice and clears the conversation and pending action on change. Automated tests passed. In an isolated VS Code window, both Qwen 2.5 3B and Qwen3 8B staged a test file only after approval. The first 8B proposal took about 36 seconds in the CPU-only test.
- GitTree 0.1.9 makes local Ollama the default AI Chat provider and adds user settings for choosing another installed model or opting in to VS Code’s model provider. Automated tests passed. In an isolated VS Code window, the installed `qwen2.5:3b` model proposed staging a temporary file, and GitTree staged it only after approval.
- GitTree 0.1.8 adds **AI Chat** for Git questions and plain-language instructions, with explicit approval for suggested actions. Automated tests with a mocked model verified action validation, approval, replay prevention, and rejection after staged content changes. A VS Code test window verified prompt submission and guidance when a model is unavailable.
- Local `graphify-out/` architecture-analysis artifacts are now ignored and excluded from VSIX packages so repository mapping data and generated sidecars are not shipped. Verified by rebuilding the package after generating the project graph.
- Added `SESSION_HANDOFF.md` with the current architecture summary, verification results, and next-session instructions so work can resume after a system reboot.

### 2026-12-06

- GitTree 0.1.7 adds a **GitHub connection** section that shows the signed-in username and links to the selected project's GitHub repositories, with sign-in available directly from the sidebar. Verified signed-out guidance and link updates when switching projects in a VS Code test window. Automated tests passed and cover account changes with mocked sessions and separate pull and push destinations.
- GitTree 0.1.6 adds **Upload New Repository** at the top of the sidebar. It guides folder setup and the first commit, then opens the existing GitHub publish flow. A pending first push brings **Finish Publishing** to the same location. Verified initialization and first-commit guidance in a VS Code test window. Automated tests passed and cover folder selection and publish retry with a mocked GitHub API.
- GitTree 0.1.5 uses the updated bull artwork from `icon.png` in Extensions and a monochrome bull with a Git branch cutout in the Activity Bar. The new container identifier bypasses the previous icon cache. Automated tests passed. In an isolated VS Code window seeded with the cat icon cache, the sidebar opened with the bull emblem and the obsolete entry disappeared.
- GitTree 0.1.4 gives the Activity Bar container a new identifier to bypass VS Code’s cached 0.1.0 branch icon. The repository sidebar keeps its existing view identifier, and the Activity Bar entry may return to its default position. Automated tests passed. In an isolated VS Code window seeded with the old cache, the sidebar opened, the new entry used the cat emblem, and the obsolete entry disappeared.
- GitTree 0.1.3 uses the supplied `icon.png` as the Extensions panel icon and adapts its circular cat emblem for the small, single-color Activity Bar slot. Automated tests passed, and both packaged assets matched their source files.
- Released GitTree 0.1.2 with a square tree badge in the Activity Bar and a green tree icon in the Extensions panel. Automated tests passed, and both icon files matched the assets installed in the default VS Code profile. Verify the change in an already-open window after reloading it.
- Released GitTree 0.1.1 with an evergreen Activity Bar icon to make GitTree easier to distinguish from Source Control. Local packaging now preserves the relative link from the README to this guide. The automated tests passed, and the VSIX contains the updated icon.
- Added this guide and the repository instruction that requires documentation updates with future project changes. Checked the workflows, paths, requirements, and verification claims against the source, manifest, existing tests, and initial build results.
- Built and packaged GitTree 0.1.0. The initial version provides the Git sidebar, repository setup, local changes and branch controls, GitHub publishing with retry, and pull request creation. The VSIX installed successfully in a separate VS Code profile.
