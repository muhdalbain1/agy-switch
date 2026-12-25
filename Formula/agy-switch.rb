class AgySwitch < Formula
  desc "Zero-network, OS-keyring-backed multi-account switcher for Google Antigravity"
  homepage "https://github.com/ifelseboyxx/agy-switch"
  url "https://github.com/ifelseboyxx/agy-switch/releases/download/v0.4.0/agy-switch.mjs",
      using: :nounzip
  sha256 "1d06ea417c7c3aa764790380b823f8eae6f96381dce766cd5548328aaa39f098"
  license "MIT"

  depends_on "node"

  def install
    libexec.install "agy-switch.mjs" => "cli.mjs"
    (bin/"agy-switch").write <<~EOS
      #!/bin/sh
      exec "#{formula_opt_bin("node")}/node" "#{libexec}/cli.mjs" "$@"
    EOS
  end

  test do
    assert_match "agy-switch #{version}", shell_output("#{bin}/agy-switch --version")
  end
end
