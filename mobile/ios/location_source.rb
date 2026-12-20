# The provider's Android result already has "mocked". Add the corresponding
# Core Location flag to the very same fix on iOS. Generate a build input under
# Pods so clean npm installs never undo it or mutate a shared dependency.
def add_location_source(installer)
  target = installer.pods_project.targets.find { |t| t.name == 'react-native-geolocation-service' }
  ref = target&.source_build_phase&.files_references&.find { |f| f.path.end_with?('LocationUtils.swift') }
  raise 'Review the geolocation provider source layout before building' unless ref

  original = File.read(File.join(__dir__, '../node_modules/react-native-geolocation-service/ios/LocationUtils.swift'))
  start = "func locationToDict(_ location: CLLocation) -> [String: Any] {\n  return ["
  finish = "  ]\n}\n\nfunc buildError("
  unless original.scan(start).length == 1 && original.scan(finish).length == 1
    raise 'Review locationToDict after upgrading react-native-geolocation-service'
  end
  source = original.sub(start, start.sub('return [', 'var result: [String: Any] = ['))
  source.sub!(finish, <<~SWIFT.chomp)
      ]
      if #available(iOS 15.0, *), let info = location.sourceInformation {
        result["mocked"] = info.isSimulatedBySoftware
      }
      return result
    }

    func buildError(
  SWIFT
  name = 'CoffeeShopLocationUtils.swift'
  File.write(installer.sandbox.root + name, source)
  ref.source_tree = 'SOURCE_ROOT'
  ref.path = name
end
