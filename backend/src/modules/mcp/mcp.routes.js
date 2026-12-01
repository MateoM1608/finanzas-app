import { Router } from 'express';
import { z } from 'zod';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { requireAuth } from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/asyncHandler.js';
import { listarConexiones, crearConexion, eliminarConexion, autenticarToken } from './conexionesMcp.service.js';
import { crearServidorMcp } from './mcp.server.js';
import { ipDe } from '../../utils/limiteIntentos.js';

const crearConexionSchema = z.object({
  nombre: z.string().trim().min(1).max(60),
  puedeRegistrar: z.boolean().default(false),
  password: z.string().min(1).max(200),
});

// Gestión de conexiones desde Cuenta (sesión normal del navegador).
export const conexionesMcpRouter = Router();
conexionesMcpRouter.use(requireAuth);
conexionesMcpRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ conexiones: await listarConexiones(req.usuario) });
  }),
);
conexionesMcpRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    res.status(201).json(await crearConexion(req.usuario, crearConexionSchema.parse(req.body), ipDe(req)));
  }),
);
conexionesMcpRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    await eliminarConexion(req.usuario, req.params.id);
    res.status(204).send();
  }),
);

function errorJsonRpc(res, status, mensaje) {
  res.status(status).json({ jsonrpc: '2.0', error: { code: -32001, message: mensaje }, id: null });
}

/**
 * Servidor MCP (Streamable HTTP sin sesión): cada POST trae el token en
 * `Authorization: Bearer fin_mcp_…` y se atiende con un servidor nuevo, así
 * funciona como función serverless en Vercel. Respuestas en JSON, sin SSE.
 */
export const mcpRouter = Router();
mcpRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const encabezado = req.get('authorization') ?? '';
    const token = encabezado.startsWith('Bearer ') ? encabezado.slice(7).trim() : null;
    const acceso = token ? await autenticarToken(token) : null;
    if (!acceso) {
      res.set('WWW-Authenticate', 'Bearer realm="finanzas-app"');
      return errorJsonRpc(res, 401, 'Token inválido o revocado. Crea una conexión nueva en la app: Cuenta → Conexiones.');
    }

    const server = crearServidorMcp(acceso.usuario, { puedeRegistrar: acceso.conexion.puedeRegistrar });
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    res.on('close', () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  }),
);
// Sin sesiones no hay flujo de eventos (GET) ni cierre de sesión (DELETE).
mcpRouter.all('/', (req, res) => {
  res.set('Allow', 'POST');
  errorJsonRpc(res, 405, 'Método no permitido');
});
