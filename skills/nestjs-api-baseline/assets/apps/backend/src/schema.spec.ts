import { NestFactory } from '@nestjs/core';
import { GraphQLSchemaBuilderModule, GraphQLSchemaFactory } from '@nestjs/graphql';
import { printSchema } from 'graphql';
import { AuthResolver } from './auth/auth.resolver';
// Importe TODOS os resolvers (ou uma lista única exportada, a mesma que o emit-schema usa).

/**
 * Gera o schema code-first com todos os resolvers, sem banco nem app. Pega `@Args` nullable sem
 * `type`, enum não registrado e campo com tipo `Object` antes do boot. Confira as assinaturas
 * que o front usa: quebrar uma delas é quebrar o cliente.
 */
describe('schema GraphQL', () => {
  it('monta com todos os resolvers', async () => {
    const app = await NestFactory.create(GraphQLSchemaBuilderModule, { logger: false });
    await app.init();
    const schema = await app.get(GraphQLSchemaFactory).create([AuthResolver]);
    const sdl = printSchema(schema);
    await app.close();

    for (const signature of ['requestLoginCode(email: String!)', 'refreshSession(refreshToken: String!)']) {
      expect(sdl).toContain(signature);
    }
  });
});
