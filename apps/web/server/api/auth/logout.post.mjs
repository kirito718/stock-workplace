import { defineEventHandler } from 'h3';
import { endBrowserSession, privateResponse } from '../../utils/browser-auth.mjs';

export default defineEventHandler((event) => {
  privateResponse(event);
  return endBrowserSession(event);
});
