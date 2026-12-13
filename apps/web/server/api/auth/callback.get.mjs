import { defineEventHandler, sendRedirect } from 'h3';
import { finishBrowserLogin, privateResponse } from '../../utils/browser-auth.mjs';

export default defineEventHandler(async (event) => {
  privateResponse(event);
  return sendRedirect(event, await finishBrowserLogin(event) ? '/' : '/?login=failed', 303);
});
