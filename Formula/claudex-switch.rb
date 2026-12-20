class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.36.2"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.2/claudex-switch-darwin-arm64.tar.gz"
      sha256 "f167f64bd1f07f659d74180686adadc8cae509f0d5338adc138b13f3bcfb3d0e"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.2/claudex-switch-darwin-x64.tar.gz"
      sha256 "e6823c0a0860b169bc42986bdfc751fa77661ee85116e64ac0f08d71cbaac7e8"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.2/claudex-switch-linux-arm64.tar.gz"
      sha256 "bf6cd86bd1f4461eeb71c47816d3f03de1e612ad316b28f6cfdb1798176efad3"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.36.2/claudex-switch-linux-x64.tar.gz"
      sha256 "4da427cdf68a3a49d9a44926ce7220adedb58c254518be0c106c7286e801aa12"
    end
  end

  def install
    bin.install "claudex-switch"
    (share/"doc"/"claudex-switch").install "LICENSE", "COMMERCIAL-LICENSING.md", "THIRD-PARTY-NOTICES.md"
  end

  test do
    assert_match "claudex-switch", shell_output("#{bin}/claudex-switch help")
  end
end
