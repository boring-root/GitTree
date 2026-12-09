# GitTree for VS Code

Use a sidebar to work with local Git repositories and GitHub.com. GitTree uses VS Code's built-in Git extension and GitHub sign-in.

See the [GitTree project guide](PROJECT.md) for architecture, troubleshooting, development, testing, and the change history.

## Install

Use desktop VS Code 1.117 or later with Git installed. In VS Code, open **Extensions**, choose **… → Install from VSIX**, and select **gittree-0.1.12.vsix**. GitTree uses the bull emblem in **Extensions** and the Activity Bar. After upgrading, run **Developer: Reload Window** if prompted.

## Ask GitTree in plain language

Open **AI Chat** in the GitTree sidebar. Try “What does staging mean?”, “Create a branch called docs”, or “Commit my staged files as Update the README”. Choose **Run Action** to approve a suggestion. Branch creation, uploading, and pull requests still use their usual forms.

AI Chat runs a free local model through Ollama by default. Select **Choose Model** in AI Chat to pick any installed local model or return to **Automatic**. Switching models starts a new conversation. For a smaller setup, install `ollama pull qwen2.5:3b`. For the larger Qwen model, run `ollama pull qwen3:8b` and select **qwen3:8b**. The **GitTree › AI: Provider** setting lets you opt in to a VS Code chat model instead.

## Check your GitHub connection

In the GitTree sidebar, **GitHub account** shows the username GitTree uses to create repositories and pull requests. Select **Sign in to GitHub** if needed. **Project on GitHub** shows the linked repository as `owner/repository`. Click it to open GitHub. The owner can be a different user or an organization, and the link stays visible when you sign out.

## Create a GitHub repository

See the [GitHub workflow diagrams](GITHUB_WORKFLOW.md) for the first upload and later updates.

1. Click the **GitTree** bull icon in the Activity Bar, then click **Upload New Repository** at the top of the sidebar. If VS Code asks you to open a project folder, choose one and click **Upload New Repository** again to initialize it.
2. For a project without a commit, select **Stage All** beside **Working Tree** or **Stage** beside individual files. Review **Staged Changes**, enter a message, and select **Commit Staged**. GitTree asks for a repository-specific author name or email if Git needs one.
3. With a committed local repository selected, click **Upload New Repository**. Sign in when prompted, enter a repository name, select **Private** or **Public**, and confirm the destination.
4. Wait for **Repository published**, then open the repository link to see your files. If GitHub created the repository and the upload stopped, click **Finish Publishing** to send the existing commit to the same repository.

## Work in an existing repository

Open the folder in VS Code or use **Clone** and enter a repository URL. Pick a repository when several are open. Click a changed file to open its diff. Stage the files you want to include, enter a message, and commit. Use **New branch**, **Switch branch**, **Fetch**, **Pull**, and **Push** to work with branches. The first push of a new branch asks which remote should track it.

To create a pull request, push your branch and select **New Pull Request**. Choose a base branch and enter the title and optional description. **Create Pull Request** shows a link to the new or existing open pull request.

Repository creation supports the signed-in personal GitHub.com account. Pull request creation supports branches in the same GitHub.com repository. Local Git operations follow VS Code and Git's existing credential and repository settings.

## Develop

Run `npm ci`. Open this folder in VS Code and press **F5** to launch the **Run GitTree** configuration. Open a test folder in the Extension Development Host and select the GitTree icon.

Run `npm test` for automated tests and `npm run package` to build the VSIX.
