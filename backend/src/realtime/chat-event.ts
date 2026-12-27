import { EventEmitter } from 'node:events';

export interface ChatMessageEvent {
  id: string;
  text: string;
  createdAt: string;
  user: {
    id: string;
    name: string;
  };
}

export const chatMessageEvents = new EventEmitter();

export function publishChatMessage(message: ChatMessageEvent): void {
  chatMessageEvents.emit('message', message);
}
