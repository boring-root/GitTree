# Upload a project to GitHub with GitTree

Open your project folder in VS Code and click the **GitTree** bull icon in the Activity Bar. Follow the first diagram to create a GitHub repository, or the second to send changes to a repository that is already linked.

## Publish a new repository

![First upload flowchart. Open the project in GitTree, initialize Git if needed, stage files, commit, publish, and check GitHub. If the first upload stops, use Finish Publishing.](docs/images/publish-first-repository.png)

If your files are already committed, continue at **Upload New Repository**. Check **GitHub account** before publishing. **Private** limits access to people you authorize. **Public** makes the repository visible to anyone.

## Push changes to an existing repository

![Later update flowchart. Check the linked repository, edit and save files, stage changes, commit, push, and verify the updated branch.](docs/images/push-later-changes.png)

**Stage** selects changes for the next commit. **Commit Staged** saves them in your local Git history. **Publish** creates the GitHub repository and uploads the current branch. **Push** sends later commits to GitHub.

For sign-in, repository connection, and publishing help, see the [GitTree project guide](PROJECT.md).
