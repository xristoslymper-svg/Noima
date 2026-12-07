'use client';
import {useTranslations} from 'next-intl';

import {useEffect, useState, useRef, createContext, useContext} from 'react';
import RecordAssistant from '@/components/overview/RecordAssistant';
import {usePathname} from 'next/navigation';
import {ACCOUNT_CHANGE_KEY, ACCOUNT_SCOPE_KEY, clearAccountRecovery, isPublicAccountPage} from '@/lib/pilot/browser-session';

export type AccountSession = {
 user_id: string;
 email: string;
 has_password: boolean;
 identity: {workspace_id: string; full_name: string; can_restore: boolean; can_invite: boolean} | null;
};
const AccountContext = createContext<AccountSession | null>(null);
export function useAccountSession() { return useContext(AccountContext); }

export default function AccountSessionBoundary({children}: {children: React.ReactNode}) {
 const t=useTranslations();

 const path = usePathname();
 const publicPage = isPublicAccountPage(path);
 const [account, setAccount] = useState<AccountSession | null>(null);
 const [error, setError] = useState(false);
 const [retry, setRetry] = useState(0);
 const scope = useRef<string | null>(null);
 const pathRef = useRef(path);pathRef.current=path;
 const verifiedAt = useRef(0),lastHint=useRef<string|null>(null);
 const verifyRef=useRef<()=>Promise<void>>(async()=>{});
 const workspaceHint=()=>{try{const raw=document.cookie?.split('; ').find(value=>value.startsWith('noima-workspace-id='));return raw?decodeURIComponent(raw.slice('noima-workspace-id='.length)):null}catch{return null}};

 useEffect(() => {
  if(publicPage) return;
  let disposed = false, checking = false;
  const controller = new AbortController();
  async function check() {
   if(checking || disposed) return;
   checking = true;
   const hint=workspaceHint();let changedDuringCheck=false;
   try {
    const response = await fetch('/api/pilot', {cache:'no-store', signal:controller.signal});
    if(disposed) return;
    const responseHint=workspaceHint();
    if(hint!==responseHint&&(hint!==null||responseHint!==null)){changedDuringCheck=true;return}
    if(response.status === 401) {
     try { clearAccountRecovery(sessionStorage); } catch {}
     window.location.replace('/login?session=expired'); return;
    }
    if(!response.ok) throw new Error('account_unavailable');
    const data: AccountSession = await response.json();
    if(disposed) return;
    if(!data.user_id) throw new Error('account_unavailable');
    const currentHint=workspaceHint();
    if(hint!==currentHint&&(hint!==null||currentHint!==null)){changedDuringCheck=true;return}
    const nextScope = `${data.user_id}:${data.identity?.workspace_id || ''}`;
    if(scope.current !== null && scope.current !== nextScope) {
     try { clearAccountRecovery(sessionStorage); } catch {}
     window.location.reload(); return;
    }
    try {
     const previous = sessionStorage.getItem(ACCOUNT_SCOPE_KEY);
     if(previous && previous !== nextScope) clearAccountRecovery(sessionStorage);
     sessionStorage.setItem(ACCOUNT_SCOPE_KEY, nextScope);
    } catch {}
    scope.current = nextScope;verifiedAt.current=Date.now();lastHint.current=currentHint;
    if(!data.identity && pathRef.current !== '/pilot' && pathRef.current !== '/account') {
     window.location.replace('/pilot'); return;
    }
    setAccount(data); setError(false);
   } catch {
    if(!disposed) setError(true);
   } finally { checking = false;if(changedDuringCheck&&!disposed)void check(); }
  }
  function visible() { if(document.visibilityState === 'visible') void check(); }
  function changed(event: StorageEvent) {
   if(event.key === ACCOUNT_CHANGE_KEY) {
    try { clearAccountRecovery(sessionStorage); } catch {}
    window.location.reload();
   }
  }
  verifyRef.current=check;
  void check();
  window.addEventListener('focus', check);
  window.addEventListener('pageshow', check);
  document.addEventListener('visibilitychange', visible);
  window.addEventListener('storage', changed);
  return () => {
   disposed = true; controller.abort();verifyRef.current=async()=>{};verifiedAt.current=0;
   window.removeEventListener('focus', check);
   window.removeEventListener('pageshow', check);
   document.removeEventListener('visibilitychange', visible);
   window.removeEventListener('storage', changed);
  };
 // Protected APIs and navigation middleware still authorize every operation.
 // Keep this account/recovery guard mounted across private routes; route changes
 // alone must not restart its verification or duplicate focus/pageshow checks.
 }, [publicPage, retry]);
 useEffect(()=>{
  if(publicPage||!verifiedAt.current)return;
  const hint=workspaceHint();
  // Reuse a recent UI identity only. Every clinical API still verifies Auth
  // and ownership; cookie changes are invalidation hints, never authorization.
  if(Date.now()-verifiedAt.current>=30000||hint!==lastHint.current&&(hint!==null||lastHint.current!==null))void verifyRef.current();
 },[path,publicPage]);

 if(publicPage) return children;
 if(!account) return <main className="pilot-page"><section className="pilot-card">{error ? <><h1>{t('errors.accountLoad')}</h1><p>{t('errors.checkConnection')}</p><button onClick={() => {setError(false); setRetry(value => value + 1);}}>{t('common.retry')}</button></> : <p role="status">{t('settings.workspaceLoading')}</p>}</section></main>;
 return <AccountContext.Provider value={account}>{children}{account.identity&&<RecordAssistant synthetic={path==='/patients/demo/synthetic-copilot'}/>}</AccountContext.Provider>;
}
