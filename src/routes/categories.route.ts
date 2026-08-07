import type { FastifyInstance } from 'fastify';
import * as categoryService from '../services/category.service.js';

export async function categoryRoutes(app: FastifyInstance) {
  app.get('/categories', async () => {
    return categoryService.listCategories();
  });
}
