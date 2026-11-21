/**
 * Vercel Function entry point. One shared function serves every /api/* path
 * (see the rewrite in vercel.json); routing happens inside the handler.
 */
import { handle } from '../server/handler.js'

export default {
  fetch(request: Request): Promise<Response> {
    return handle(request)
  },
}
