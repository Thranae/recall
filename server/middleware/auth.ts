import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { db } from '../db';
import { getJwtSecret } from '../config/security';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface AuthRequest extends Request {
  user?: AuthUser;
}

export async function authMiddleware(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  // Only allow query param token on image streaming endpoints; require Bearer header everywhere else
  let token: string | undefined;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.substring(7);
  } else if (
    req.method === 'GET' &&
    req.baseUrl.endsWith('/screenshots') &&
    req.path.startsWith('/image/') &&
    req.query &&
    typeof req.query.token === 'string'
  ) {
    token = req.query.token;
  }

  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Authentication token is required' });
    return;
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret()) as AuthUser;
    if (!decoded?.id) {
      res.status(401).json({ error: 'Unauthorized: Invalid token payload' });
      return;
    }
    req.user = decoded;

    // Self-healing user persistence across serverless ephemeral storage without overwriting existing rows
    try {
      const checkUser = db.prepare('SELECT id, email FROM users WHERE id = ?');
      const userExists = (await checkUser.get(decoded.id)) as any;
      if (!userExists) {
        if (decoded.email) {
          const checkEmail = db.prepare('SELECT id FROM users WHERE email = ?');
          const existingByEmail = (await checkEmail.get(decoded.email.toLowerCase().trim())) as any;
          if (existingByEmail) {
            try {
              await db.prepare('UPDATE screenshots SET user_id = ? WHERE user_id = ?').run(decoded.id, existingByEmail.id);
              await db.prepare('UPDATE extracted_messages SET user_id = ? WHERE user_id = ?').run(decoded.id, existingByEmail.id);
              await db.prepare('UPDATE game_results SET user_id = ? WHERE user_id = ?').run(decoded.id, existingByEmail.id);
            } catch {}
            await db.prepare('UPDATE users SET id = ?, name = COALESCE(?, name) WHERE email = ?')
              .run(decoded.id, decoded.name || null, decoded.email.toLowerCase().trim());
          } else {
            await db.prepare(`
              INSERT OR IGNORE INTO users (id, email, password_hash, name, is_verified, created_at)
              VALUES (?, ?, '', ?, 1, ?)
            `).run(
              decoded.id,
              decoded.email.toLowerCase().trim(),
              decoded.name || 'Recall User',
              new Date().toISOString()
            );
          }
        } else {
          await db.prepare(`
            INSERT OR IGNORE INTO users (id, email, password_hash, name, is_verified, created_at)
            VALUES (?, ?, '', ?, 1, ?)
          `).run(
            decoded.id,
            `${decoded.id}@recall.local`,
            decoded.name || 'Recall User',
            new Date().toISOString()
          );
        }
      }
    } catch (dbErr) {
      console.warn('Could not ensure user record in DB:', dbErr);
    }

    next();
  } catch (err) {
    res.status(401).json({ error: 'Unauthorized: Token is invalid or expired' });
  }
}

