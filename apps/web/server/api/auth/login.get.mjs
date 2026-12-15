import { defineEventHandler, sendRedirect } from 'h3';
import { privateResponse, startBrowserLogin } from '../../utils/browser-auth.mjs';

export default defineEventHandler(async (event) => {
  privateResponse(event);
  return sendRedirect(event, await startBrowserLogin(event), 302);
});
