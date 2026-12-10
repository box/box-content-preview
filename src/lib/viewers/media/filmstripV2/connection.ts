type NetworkInformation = { effectiveType?: string; saveData?: boolean };

const SLOW_CONNECTION_TYPES = ['slow-2g', '2g', '3g'];

/** Whether the browser reports Data Saver or a slow connection, where preloading would compete with the video */
export function isConstrainedConnection(
    connection: NetworkInformation | undefined = (navigator as Navigator & { connection?: NetworkInformation })
        .connection,
): boolean {
    return !!connection && (!!connection.saveData || SLOW_CONNECTION_TYPES.includes(connection.effectiveType ?? ''));
}
