import { defineEventHandler } from 'h3';
import { browserStatus, privateResponse } from '../../utils/browser-auth.mjs';

export default defineEventHandler((event) => {
  privateResponse(event);
  return browserStatus(event);
});
