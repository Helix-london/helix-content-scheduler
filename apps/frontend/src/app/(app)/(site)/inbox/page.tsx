'use client';

import { useState } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useUser } from '@gitroom/frontend/components/layout/user.context';

type Item = { id: string; kind: string; text: string; sender: string; receivedAt: string;
  integration: {name: string; providerIdentifier: string} };

export default function Inbox() {
  const fetch = useFetch();
  const user = useUser();
  const [enabling, setEnabling] = useState(false);
  const [notice, setNotice] = useState('');
  const [filter, setFilter] = useState('all');
  const { data, error, isLoading, mutate } = useSWR<Item[]>(user?.orgId ? ['pilot-inbox', user.orgId, user.id] : null, async () => {
    const response = await fetch('/automations/inbox');
    if (!response.ok) throw new Error('Inbox unavailable');
    return response.json();
  }, { refreshInterval: 30000 });
  const source = (item: Item) => item.integration.providerIdentifier === 'facebook' ? 'Facebook' : 'Instagram';
  async function enableReplies() {
    setEnabling(true);
    try {
      const response = await fetch('/automations/inbox/enable', {method: 'POST'});
      if (!response.ok) throw new Error();
      const {connected, subscribed} = await response.json();
      setNotice(!connected ? 'Connect an Instagram business account or a Facebook Page first.' :
        subscribed === connected ? 'Replies enabled for your connected channels.' :
        'Enabled for '+subscribed+' of '+connected+' channels. Check channel permissions and reconnect before trying again.');
    } catch { setNotice('Could not enable replies. Please try again.'); }
    finally { setEnabling(false); }
  }
  const visible = (data || []).filter(item => filter === 'all' || source(item) === filter);
  return <main className="mx-auto w-full max-w-3xl p-4 md:p-8">
    <header className="mb-6 flex items-center justify-between gap-3"><h1 className="text-3xl font-semibold">Inbox</h1>
      <select aria-label="Filter inbox by channel" className="rounded-xl bg-newSettings px-3 py-2" value={filter} onChange={e=>setFilter(e.target.value)}>
        <option value="all">All channels</option><option>Instagram</option><option>Facebook</option>
      </select></header>
    <button type="button" className="mb-3 rounded-xl bg-newSettings px-4 py-2" disabled={enabling} onClick={enableReplies}>
      {enabling ? 'Connecting…' : 'Enable replies from connected channels'}
    </button><p role="status" className="mb-3">{notice}</p>
    {error ? <div role="alert">Couldn’t load your inbox. <button onClick={()=>mutate()}>Try again</button></div> :
      isLoading ? <p role="status">Loading messages…</p> : !visible.length ? <p>No messages for this selection.</p> :
      <><p className="mb-3 text-sm">Latest 100 received messages</p><ul className="divide-y divide-tableBorder rounded-2xl bg-newSettings px-5">
        {visible.map(item=><li key={item.id} className="py-4">
          <div className="flex flex-wrap justify-between gap-2 text-sm"><span>{source(item)} · {item.integration.name} · {item.kind}</span>
            <time dateTime={item.receivedAt}>{new Date(item.receivedAt).toLocaleString()}</time></div>
          <strong className="mt-2 block">{item.sender}</strong><p className="whitespace-pre-wrap break-words">{item.text}</p>
        </li>)}</ul></>}
  </main>;
}
