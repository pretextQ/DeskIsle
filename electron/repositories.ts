export function repositorySlug(value: string | undefined): string {
  const slug = value?.trim() ?? '';
  return /^[a-z0-9][a-z0-9-]*\/[a-z0-9_-][a-z0-9_.-]*$/i.test(slug) ? slug : '';
}

export const releaseRepository = repositorySlug(process.env.DESKISLE_REPOSITORY);
export const pluginRepository = repositorySlug(process.env.DESKISLE_PLUGIN_REPOSITORY);
