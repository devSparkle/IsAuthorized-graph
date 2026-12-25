local function HasNoSuspension(Context)
	return not (Context.Player and Context.Player:GetAttribute("Suspended"))
end

return {
	"File:Developers",
	{"Team:Security", "Group:1:200-255", "!User:2,3", RequireAll = true}, --/ Senior security staff
	{
		HasNoSuspension, RequireAll = true, {
			"Gamepass:123456",
			"Keycard:Vault", --/ A check of this project
		}
	},

	Return = {
		UnlockCriteria = "Vault Access",
	},
}
