import { desc, eq } from 'drizzle-orm';
import { pluginTools, plugins, type DatabaseConnection } from '@vora/database';
import type { PluginType, ToolPermissionCategory } from '@vora/shared-types';
import { productDatabase } from '../lib/database.js';
import { ApiError, notFound } from '../lib/errors.js';

export interface PluginInput {
  projectId?: string | null;
  name: string;
  type: PluginType;
  endpoint?: string | null;
  command?: string | null;
  args?: unknown[];
  config?: Record<string, unknown>;
  enabled?: boolean;
}

export class PluginsService {
  constructor(private readonly connection: DatabaseConnection) {}

  async list() {
    return productDatabase(this.connection).select().from(plugins).orderBy(desc(plugins.updatedAt));
  }

  async get(id: string) {
    const db = productDatabase(this.connection);
    const [plugin] = await db.select().from(plugins).where(eq(plugins.id, id)).limit(1);
    if (!plugin) throw notFound('PLUGIN_NOT_FOUND', 'Plugin');
    return plugin;
  }

  async create(input: PluginInput) {
    const [plugin] = await productDatabase(this.connection)
      .insert(plugins)
      .values(input)
      .returning();
    if (!plugin) throw new Error('Plugin insert returned no row');
    return plugin;
  }

  async update(id: string, input: Partial<PluginInput>) {
    const [plugin] = await productDatabase(this.connection)
      .update(plugins)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(plugins.id, id))
      .returning();
    if (!plugin) throw notFound('PLUGIN_NOT_FOUND', 'Plugin');
    return plugin;
  }

  async remove(id: string): Promise<void> {
    const [plugin] = await productDatabase(this.connection)
      .delete(plugins)
      .where(eq(plugins.id, id))
      .returning();
    if (!plugin) throw notFound('PLUGIN_NOT_FOUND', 'Plugin');
  }

  async test(id: string) {
    const plugin = await this.get(id);
    if (plugin.type === 'mcp_stdio') {
      if (!plugin.command)
        throw new ApiError(400, 'VALIDATION_ERROR', 'stdio plugin command is required');
      return { ok: true, transport: plugin.type, message: 'stdio configuration is valid' };
    }
    if (!plugin.endpoint)
      throw new ApiError(400, 'VALIDATION_ERROR', 'HTTP plugin endpoint is required');
    const response = await fetch(plugin.endpoint, {
      method: 'GET',
      signal: AbortSignal.timeout(5_000),
    });
    return { ok: response.ok, status: response.status, transport: plugin.type };
  }

  async tools(id: string) {
    await this.get(id);
    return productDatabase(this.connection)
      .select()
      .from(pluginTools)
      .where(eq(pluginTools.pluginId, id))
      .orderBy(pluginTools.name);
  }

  async addTool(
    id: string,
    input: {
      name: string;
      description?: string;
      inputSchema: Record<string, unknown>;
      permissionCategory: ToolPermissionCategory;
      enabled?: boolean;
    },
  ) {
    await this.get(id);
    const [tool] = await productDatabase(this.connection)
      .insert(pluginTools)
      .values({ pluginId: id, ...input })
      .returning();
    if (!tool) throw new Error('Plugin tool insert returned no row');
    return tool;
  }
}
