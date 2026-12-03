'use client';

import React, { type ReactNode, useId, useState } from 'react';

export interface SchedulerStartProps {
  connectedCount: number;
  connectControl: ReactNode;
  composeControl: ReactNode;
}

const steps = [
  'Upload your finished media once.',
  'Choose where it should go.',
  'Make optional edits for each platform.',
  'Check the time and time zone.',
  'Do a final check before scheduling.',
];

export const SchedulerStart = ({
  connectedCount,
  connectControl,
  composeControl,
}: SchedulerStartProps) => {
  const [open, setOpen] = useState(connectedCount === 0);
  const uid = useId();
  const bodyId = `${uid}-body`;
  const count = connectedCount;
  const hasChannels = count > 0;
  const noun = count === 1 ? 'channel' : 'channels';

  return (
    <section className="ss" aria-labelledby={`${uid}-title`}>
      <header className="ss-head">
        <div>
          <h2 id={`${uid}-title`} className="ss-title">
            {hasChannels ? 'Upload and schedule' : 'Connect a channel'}
          </h2>
          {hasChannels && (
            <p className="ss-count">
              {count} {noun} connected.
            </p>
          )}
        </div>
        <button
          type="button"
          className="ss-toggle"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Collapse' : 'Expand'}
        </button>
      </header>

      <div id={bodyId} hidden={!open} className="ss-body">
        <p className="ss-lead">
          {hasChannels
            ? 'Add your finished photo or video, then choose the accounts it should reach.'
            : 'Connect at least one channel to begin planning posts.'}
        </p>
        <div className="ss-action">{hasChannels ? composeControl : connectControl}</div>
        <h3 className="ss-sub">How it works</h3>
        <ol className="ss-steps">
          {steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <p className="ss-note">
          Scheduling saves your plan. Publishing depends on each platform, and
          you can review the outcome of every post afterwards.
        </p>
      </div>

      <style jsx>{`
        .ss { background: #fbf8f1; color: #1c1f26; border: 1px solid #d9d2c3; border-radius: 20px; padding: 16px; margin: 0 0 16px; }
        .ss-head { display: flex; flex-direction: column; gap: 12px; }
        .ss-title { font: 600 1.35rem/1.2 system-ui, sans-serif; letter-spacing: -0.035em; margin: 0; }
        .ss-count, .ss-lead, .ss-note { margin: 4px 0 0; font-size: 0.9rem; line-height: 1.5; }
        .ss-note { color: #4a4f5a; }
        .ss-body { display: grid; gap: 12px; margin-top: 12px; }
        .ss-body[hidden] { display: none; }
        .ss-sub { font: 600 0.85rem/1.3 system-ui, sans-serif; letter-spacing: 0.04em; text-transform: uppercase; color: #8a4f2a; margin: 4px 0 0; }
        .ss-steps { margin: 0; padding-left: 1.25rem; font-size: 0.9rem; line-height: 1.6; }
        .ss-action { display: block; }
        .ss-toggle { align-self: flex-start; background: transparent; color: #1c1f26; border: 1px solid #1c1f26; border-radius: 999px; padding: 8px 16px; min-height: 44px; font: inherit; cursor: pointer; }
        .ss-toggle:hover { background: #efe8d8; }
        .ss :global(button:focus-visible),
        .ss-toggle:focus-visible { outline: 3px solid #8a4f2a; outline-offset: 2px; }
        .ss-action :global(button) { width: 100%; min-height: 44px; }
        @media (min-width: 720px) {
          .ss { padding: 20px 24px; }
          .ss-head { flex-direction: row; justify-content: space-between; align-items: flex-start; }
          .ss-body { grid-template-columns: 1fr 1fr; column-gap: 32px; }
          .ss-lead, .ss-action { grid-column: 1; }
          .ss-sub, .ss-steps, .ss-note { grid-column: 2; }
          .ss-lead, .ss-action { grid-row: auto; }
          .ss-action :global(button) { width: auto; }
        }
        @media (prefers-reduced-motion: no-preference) {
          .ss-toggle { transition: background-color 0.15s ease; }
        }
      `}</style>
    </section>
  );
};
