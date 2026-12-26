import {useEffect, useState} from 'react';
import type {ServerInfo} from '@shared/schema';
import {useServer} from '@contexts/ServerContext';
import {getActiveServerInfo, loadActiveServerInfo} from '@services/serverStore';

/**
 * What the active server said about itself (`GET /api/server-info`), or null
 * while it has not been asked or could not be reached. Starts from what is
 * already known, so a screen does not flicker when the answer is cached.
 */
export function useServerInfo(): ServerInfo | null {
  const {server} = useServer();
  const [info, setInfo] = useState<ServerInfo | null>(getActiveServerInfo);

  useEffect(() => {
    let current = true;
    setInfo(getActiveServerInfo());
    loadActiveServerInfo()
      .then(loaded => {
        if (current) setInfo(loaded);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [server]);

  return info;
}
