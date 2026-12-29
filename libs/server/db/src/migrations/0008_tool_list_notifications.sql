CREATE FUNCTION notify_gateway_tools_changed() RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM pg_notify('gateway_tools_changed', TG_TABLE_NAME);
  RETURN NULL;
END;
$$;

CREATE TRIGGER roles_gateway_tools_changed
AFTER INSERT OR UPDATE OR DELETE ON roles
FOR EACH STATEMENT EXECUTE FUNCTION notify_gateway_tools_changed();

CREATE TRIGGER user_roles_gateway_tools_changed
AFTER INSERT OR UPDATE OR DELETE ON user_roles
FOR EACH STATEMENT EXECUTE FUNCTION notify_gateway_tools_changed();

CREATE TRIGGER role_permissions_gateway_tools_changed
AFTER INSERT OR UPDATE OR DELETE ON role_permissions
FOR EACH STATEMENT EXECUTE FUNCTION notify_gateway_tools_changed();

CREATE TRIGGER mcp_servers_gateway_tools_changed
AFTER INSERT OR UPDATE OR DELETE ON mcp_servers
FOR EACH STATEMENT EXECUTE FUNCTION notify_gateway_tools_changed();

CREATE TRIGGER mcp_tools_gateway_tools_changed
AFTER INSERT OR UPDATE OR DELETE ON mcp_tools
FOR EACH STATEMENT EXECUTE FUNCTION notify_gateway_tools_changed();

CREATE TRIGGER access_team_members_gateway_tools_changed
AFTER INSERT OR UPDATE OR DELETE ON access_team_members
FOR EACH STATEMENT EXECUTE FUNCTION notify_gateway_tools_changed();

CREATE TRIGGER temporary_access_requests_gateway_tools_changed
AFTER UPDATE OR DELETE ON temporary_access_requests
FOR EACH STATEMENT EXECUTE FUNCTION notify_gateway_tools_changed();

-- Lets gateways close MCP sessions promptly after token revocation or user deactivation.
CREATE TRIGGER agent_tokens_gateway_tools_changed
AFTER UPDATE OF revoked_at, expires_at OR DELETE ON agent_tokens
FOR EACH STATEMENT EXECUTE FUNCTION notify_gateway_tools_changed();

CREATE TRIGGER users_gateway_tools_changed
AFTER UPDATE OF is_active OR DELETE ON users
FOR EACH STATEMENT EXECUTE FUNCTION notify_gateway_tools_changed();
