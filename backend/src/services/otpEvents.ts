import { EventEmitter } from 'node:events';

export interface OtpQueuedEvent {
  channel: 'whatsapp' | 'email' | 'sms';
  id: string;
  purpose: string;
  createdAt: string;
}

const emitter = new EventEmitter();
emitter.setMaxListeners(50);

export function emitOtpQueued(event: OtpQueuedEvent): void {
  emitter.emit('otp_queued', event);
}

export function onOtpQueued(listener: (event: OtpQueuedEvent) => void): () => void {
  emitter.on('otp_queued', listener);
  return () => {
    emitter.off('otp_queued', listener);
  };
}
