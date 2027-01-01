/** The only sites that the built game runs on, with their subdomains, such as www. */
export const DOMAINS = ['fartingponies.com', 'dancingponies.fr'];

/** Whether the game may run on this host. */
export function isAllowedHost(host: string): boolean {
    return DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}
