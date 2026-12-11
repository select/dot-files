# Add deno completions to search path
if [[ ":$FPATH:" != *":$HOME/.zsh/completions:"* ]]; then export FPATH="$HOME/.zsh/completions:$FPATH"; fi
export DISABLE_AUTO_TITLE='true'
export CHROME_BIN='/usr/bin/chromium-browser'
export NODE_ENV='development'
export JIRA_BRANCH_REGEX='s/.*([A-Z0-9]{2}-[0-9]+).*/\1/p'
export NODE_PATH=$HOME/.npm-global/lib/node_modules
export PYTHONPATH=$HOME/.local/lib/python3.10/site-packages
export TMPDIR=~/tmp/
export GH_TELEMETRY=false
export EDITOR='vim'

# ========= PATH =========
export GOPATH=$HOME/go
export PATH=$PATH:$HOME/.bun/bin:$GOPATH/bin:$HOME/.cargo/bin
# If you come from bash you might have to change your $PATH.
export PATH=$HOME/bin:$HOME/.local/bin:/usr/local/bin:$HOME/.npm-global/bin:$PATH
# LM Studio CLI (lms)
export PATH="$PATH:$HOME/.lmstudio/bin"
export PATH="$HOME/.pixi/bin:$PATH"
export PATH="$HOME/.poetry/bin:$HOME/snap/bun-js/81/.bun/bin:$PATH"
# AGS/Astal typelibs (meson installs under /usr/local; AstalTray under ~/.local)
export GI_TYPELIB_PATH="/usr/local/lib/x86_64-linux-gnu/girepository-1.0:$HOME/.local/lib/x86_64-linux-gnu/girepository-1.0${GI_TYPELIB_PATH:+:$GI_TYPELIB_PATH}"
export LD_LIBRARY_PATH="$HOME/.local/lib/x86_64-linux-gnu:/usr/local/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

# ========= PNPM =========
export PNPM_HOME="$HOME/.local/share/pnpm"
# Remove the legacy pnpm v10 bin location from inherited shell environments.
path=(${path:#$PNPM_HOME})
case ":$PATH:" in
  *":$PNPM_HOME/bin:"*) ;;
  *) export PATH="$PNPM_HOME/bin:$PATH" ;;
esac
# pnpm end

# tabtab source for packages
# uninstall by removing these lines
[[ -f ~/.config/tabtab/zsh/__tabtab.zsh ]] && . ~/.config/tabtab/zsh/__tabtab.zsh || true

# only unlock the ssh keys once, the use them in every shell
# eval $(ssh-agent)
# keychain -q

export PYENV_ROOT="$HOME/.pyenv"
[[ -d $PYENV_ROOT/bin ]] && export PATH="$PYENV_ROOT/bin:$PATH"
[[ -d $PYENV_ROOT/shims ]] && export PATH="$PYENV_ROOT/shims:$PATH"
pyenv() {
  unset -f pyenv
  eval "$(command pyenv init -)"
  pyenv "$@"
}

export NVM_DIR="$HOME/.nvm"
# Put default nvm node on PATH immediately without loading nvm.sh
if [[ -r "$NVM_DIR/alias/default" ]]; then
  _nvm_def=$(<"$NVM_DIR/alias/default")
  _nvm_def=${_nvm_def#v}
  _nvm_matches=("$NVM_DIR"/versions/node/v${_nvm_def}*(Nn[-1]))
  (( ${#_nvm_matches} )) && export PATH="${_nvm_matches[1]}/bin:$PATH"
  unset _nvm_def _nvm_matches
fi

_load_nvm() {
  unset -f nvm _load_nvm 2>/dev/null
  [ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"  # This loads nvm
  [ -s "$NVM_DIR/bash_completion" ] && \. "$NVM_DIR/bash_completion"  # This loads nvm bash_completion
}

nvm() {
  _load_nvm
  nvm "$@"
}

_has_nvmrc() {
  local dir="$PWD"
  while [[ -n "$dir" ]]; do
    [[ -f "$dir/.nvmrc" ]] && return 0
    [[ "$dir" == "/" ]] && break
    dir="${dir:h}"
  done
  return 1
}

autoload -U add-zsh-hook
load-nvmrc() {
  if ! (( $+functions[_load_nvm] )); then
    # nvm is already loaded: run full auto-switch logic
    local node_version="$(nvm version)"
    local nvmrc_path="$(nvm_find_nvmrc)"

    if [ -n "$nvmrc_path" ]; then
      local nvmrc_node_version=$(nvm version "$(cat "${nvmrc_path}")")

      if [ "$nvmrc_node_version" = "N/A" ]; then
        nvm install
      elif [ "$nvmrc_node_version" != "$node_version" ]; then
        nvm use
      fi
    elif [ "$node_version" != "$(nvm version default)" ]; then
      echo "Reverting to nvm default version"
      nvm use default
    fi
  elif _has_nvmrc; then
    # Only load nvm on demand when entering a directory with .nvmrc
    _load_nvm
    load-nvmrc
  fi
}
add-zsh-hook chpwd load-nvmrc
load-nvmrc
fpath+=~/.zfunc
source "$HOME/.deno/env"

# ========= Oh My Zsh =========
export ZSH=$HOME/.oh-my-zsh
ZSH_THEME="frisk"
export FZF_BASE='/usr/bin/fzf'
plugins=(pnpm task ansible aws jira colorize colored-man-pages emoji-clock terraform pip git npm sudo docker command-not-found extract copypath cp history fzf zsh-autosuggestions z)
source $ZSH/oh-my-zsh.sh
bindkey '^ ' autosuggest-execute

# ========= Aliases & Sources =========
source $HOME/.aliases
[ -f $HOME/.env-private ] && source $HOME/.env-private
source ~/.fzf-key-bindings.zsh

# AsyncAPI CLI Autocomplete
ASYNCAPI_AC_ZSH_SETUP_PATH=$HOME/.cache/@asyncapi/cli/autocomplete/zsh_setup && test -f $ASYNCAPI_AC_ZSH_SETUP_PATH && source $ASYNCAPI_AC_ZSH_SETUP_PATH; # asyncapi autocomplete setup

# bun completions
[ -s "$HOME/.bun/_bun" ] && source "$HOME/.bun/_bun"


# Import pywal colors
if [ -f ~/.cache/wal/sequences ]; then
  cat ~/.cache/wal/sequences
fi

# Local Taskfile wrapper: route local-only hub kind tasks without needing -t
unalias t 2>/dev/null || true
t() {
  case "${1:-}" in
    kind:hub:fastinstall|cluster:repair-cni|cluster:repair-hub-catalog)
      local root
      root="$(git rev-parse --show-toplevel 2>/dev/null)"
      if [ -n "$root" ] && [ -f "$root/kind/Taskfile.fastinstall.local.yaml" ]; then
        command task -t "$root/kind/Taskfile.fastinstall.local.yaml" "$@"
        return
      fi
      ;;
  esac
  command task "$@"
}


