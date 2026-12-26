// The repository, and where GitHub Pages serves its site. A workflow says which it runs for, so the check
// follows by itself when the repository is renamed.

export const REPOSITORY = process.env.GITHUB_REPOSITORY || 'sskirby/star-melee';

const [owner, name] = REPOSITORY.split('/');
export const SITE = `https://${owner}.github.io/${name}/`;
