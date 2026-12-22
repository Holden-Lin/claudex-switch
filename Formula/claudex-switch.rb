class ClaudexSwitch < Formula
  desc "Switch between Claude Code, Codex, and OpenCode accounts with ease"
  homepage "https://github.com/Holden-Lin/claudex-switch"
  version "1.41.1"
  # The MIT + Commons Clause combination has no SPDX identifier; see LICENSE.
  license :cannot_represent

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.41.1/claudex-switch-darwin-arm64.tar.gz"
      sha256 "950b261ed0bea7a611065c1a17217eced39c8fc99d206b27e32fdb2f61938bc7"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.41.1/claudex-switch-darwin-x64.tar.gz"
      sha256 "b58e10fc10f2478ea17da3cc27677dc7e4088d5343991c2985eee543a1dfceb5"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.41.1/claudex-switch-linux-arm64.tar.gz"
      sha256 "9381063784473a13f8a1c1ebcc0da26748af7f64c27e3ae85c9419871a593051"
    else
      url "https://github.com/Holden-Lin/claudex-switch/releases/download/v1.41.1/claudex-switch-linux-x64.tar.gz"
      sha256 "9aa3da226715d2fac9dc3c631c4ca7b1e2aebe1da9c1c7338beea12dd55250f1"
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
