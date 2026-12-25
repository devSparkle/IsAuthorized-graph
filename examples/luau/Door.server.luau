local IsAuthorized = require("./IsAuthorized")

local LobbyPermissions = {"Group:1", "Gamepass:123456"}

local function OnTouched(Player)
	if IsAuthorized("Vault Access", Player) then
		print("Vault")
	elseif IsAuthorized("&Team:Security;!User:2", Player) then
		print("Office")
	elseif IsAuthorized(LobbyPermissions, Player) then
		print("Lobby")
	end
end

return OnTouched
