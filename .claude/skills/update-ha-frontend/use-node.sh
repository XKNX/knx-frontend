# Switches the current shell to the Node version upstream builds with. Source it from the
# repository root, in every command that runs node or pnpm:
#
#   . .claude/skills/update-ha-frontend/use-node.sh [tag] && <command>
#
# With a tag: the version in that tag's .nvmrc (the tag has to be fetched in the submodule).
# Without: the version in this repository's .nvmrc.
# Fails without changing anything when that version can't be provided.

if [ -n "$1" ]; then
  _wanted_node=$(git -C homeassistant-frontend show "$1:.nvmrc") || return 1
else
  _wanted_node=$(cat .nvmrc) || return 1
fi
_wanted_node=${_wanted_node#v}

_node_matches() {
  case "$(node -v 2>/dev/null)" in
    "v$_wanted_node" | "v$_wanted_node".*) return 0 ;;
  esac
  return 1
}

if ! _node_matches; then
  # nvm is a shell function. A shell that is not a login shell has neither it nor NVM_DIR.
  if ! type nvm >/dev/null 2>&1; then
    for _nvm_dir in "$NVM_DIR" "$HOME/.nvm" /opt/nvm; do
      if [ -s "$_nvm_dir/nvm.sh" ]; then
        export NVM_DIR="$_nvm_dir"
        . "$_nvm_dir/nvm.sh" --no-use
        break
      fi
    done
  fi
  if type nvm >/dev/null 2>&1; then
    # installs the version when it is missing, then uses it
    _nvm_output=$(nvm install "$_wanted_node" 2>&1) || echo "$_nvm_output" >&2
    nvm use "$_wanted_node" >/dev/null 2>&1
  fi
fi

if ! _node_matches; then
  echo "use-node: Node $_wanted_node is wanted, $(node -v 2>/dev/null || echo none) is in use and nvm could not provide it" >&2
  return 1
fi
echo "use-node: Node $(node -v)"
