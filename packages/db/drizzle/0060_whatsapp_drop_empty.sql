-- Mensagens de sincronização/protocolo (sem conteúdo) que viraram "não suportada".
DELETE FROM "whatsapp_messages" WHERE "kind" = 'other' AND "body" = '' AND "media_status" = 'none';--> statement-breakpoint
-- Conversas que ficaram sem mensagem, sem envio na fila, sem dono nem acesso de agente.
DELETE FROM "whatsapp_conversations" c WHERE NOT EXISTS (SELECT 1 FROM "whatsapp_messages" m WHERE m."conversation_id" = c."id") AND NOT EXISTS (SELECT 1 FROM "whatsapp_outbox" o WHERE o."conversation_id" = c."id") AND c."owner_kind" = 'none' AND c."agent_access" = 'none';
